//! 手动导出 / 导入备份、作品导出、异常退出恢复记录（计划书 §16.2）。
//!
//! - 导出：前端先把数据库副本写进 `staging/export/`（清掉 API Key），这里再复制图片目录、写清单，打包成一个 zip。
//! - 导入：把 zip（或本机的某份自动备份）解到 `staging/import/`，前端迁移副本并写入主数据库后，再由这里放好图片。
//! - 恢复记录：编辑中尚未写进数据库的内容另存在 `recovery/<key>.json`，保存成功后删除；启动时还在的就是没写进去的。
//!
//! 导出目标和导入来源是用户在系统对话框里选的路径，其余文件名都经过白名单校验。

use crate::app_files::{
    copy_dir, validate_name, write_atomic, BACKED_UP_DIRS, BACKUPS_DIR, DATABASE_FILE_NAME,
    MANIFEST_FILE,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const STAGING_DIR: &str = "staging";
const EXPORT_STAGING: &str = "export";
const IMPORT_STAGING: &str = "import";
const RECOVERY_DIR: &str = "recovery";
const RECOVERY_EXT: &str = "json";
/// 导入的 zip 解压后最多 4 GB，防止压缩炸弹写满磁盘
const MAX_IMPORT_BYTES: u64 = 4 * 1024 * 1024 * 1024;

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportStaging {
    pub database_path: String,
    pub manifest_json: String,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryFile {
    pub key: String,
    pub json: String,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileCopy {
    pub dir: String,
    pub from: String,
    pub to: String,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("无法确定数据目录：{e}"))
}

fn staging(base: &Path, which: &str) -> PathBuf {
    base.join(STAGING_DIR).join(which)
}

fn reset_dir(path: &Path) -> Result<(), String> {
    if path.exists() {
        fs::remove_dir_all(path).map_err(|e| format!("清理临时目录失败：{e}"))?;
    }
    fs::create_dir_all(path).map_err(|e| format!("创建临时目录失败：{e}"))
}

fn check_backed_up_dir(dir: &str) -> Result<(), String> {
    if BACKED_UP_DIRS.contains(&dir) {
        Ok(())
    } else {
        Err(format!("目录不合法：{dir}"))
    }
}

// ---------- 导出 ----------

/// 清空导出临时目录，返回数据库副本应写入的绝对路径
pub fn export_prepare_in(base: &Path) -> Result<String, String> {
    let dir = staging(base, EXPORT_STAGING);
    reset_dir(&dir)?;
    Ok(dir.join(DATABASE_FILE_NAME).to_string_lossy().into_owned())
}

fn zip_dir(source: &Path, dest: &Path) -> Result<(), String> {
    let tmp = dest.with_extension("zip-writing");
    let file = fs::File::create(&tmp).map_err(|e| format!("无法写入导出文件：{e}"))?;
    let mut writer = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut stack = vec![source.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let mut entries: Vec<_> = fs::read_dir(&dir)
            .map_err(|e| format!("读取目录失败：{e}"))?
            .flatten()
            .collect();
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let path = entry.path();
            let rel = path
                .strip_prefix(source)
                .map_err(|e| format!("路径错误：{e}"))?
                .to_string_lossy()
                .replace('\\', "/");
            if path.is_dir() {
                writer
                    .add_directory(format!("{rel}/"), options)
                    .map_err(|e| format!("写入压缩包失败：{e}"))?;
                stack.push(path);
            } else {
                writer
                    .start_file(rel, options)
                    .map_err(|e| format!("写入压缩包失败：{e}"))?;
                let bytes = fs::read(&path).map_err(|e| format!("读取文件失败：{e}"))?;
                writer
                    .write_all(&bytes)
                    .map_err(|e| format!("写入压缩包失败：{e}"))?;
            }
        }
    }
    writer
        .finish()
        .map_err(|e| format!("写入压缩包失败：{e}"))?;
    fs::rename(&tmp, dest).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存导出文件失败：{e}")
    })
}

/// 复制图片目录、写清单、打包到 `dest`，最后删除临时目录（失败也删，里面没有 API Key 但不该留着）
pub fn export_finalize_in(base: &Path, manifest_json: &str, dest: &Path) -> Result<(), String> {
    let dir = staging(base, EXPORT_STAGING);
    let result = (|| {
        serde_json::from_str::<serde_json::Value>(manifest_json)
            .map_err(|e| format!("备份清单格式错误：{e}"))?;
        if !dir.join(DATABASE_FILE_NAME).is_file() {
            return Err("数据库副本不存在，导出未完成".to_string());
        }
        for sub in BACKED_UP_DIRS {
            copy_dir(&base.join(sub), &dir.join(sub))?;
        }
        write_atomic(&dir.join(MANIFEST_FILE), manifest_json.as_bytes())?;
        zip_dir(&dir, dest)
    })();
    let _ = fs::remove_dir_all(&dir);
    result
}

// ---------- 导入 ----------

fn read_staged(dir: &Path) -> Result<ImportStaging, String> {
    let manifest = dir.join(MANIFEST_FILE);
    let database = dir.join(DATABASE_FILE_NAME);
    if !manifest.is_file() || !database.is_file() {
        return Err("这不是本软件导出的备份：缺少 manifest.json 或数据库文件".into());
    }
    let manifest_json =
        fs::read_to_string(&manifest).map_err(|e| format!("读取备份清单失败：{e}"))?;
    serde_json::from_str::<serde_json::Value>(&manifest_json)
        .map_err(|e| format!("备份清单格式错误：{e}"))?;
    Ok(ImportStaging {
        database_path: database.to_string_lossy().into_owned(),
        manifest_json,
    })
}

/// 解压到导入临时目录。只接受压缩包内的相对路径（`enclosed_name` 拒绝 `..` 和绝对路径）。
/// 压缩包可能是直接打包的备份目录，也可能多套了一层文件夹，两种都认。
pub fn import_extract_in(base: &Path, source: &Path) -> Result<ImportStaging, String> {
    let dir = staging(base, IMPORT_STAGING);
    reset_dir(&dir)?;
    let result = (|| {
        let file = fs::File::open(source).map_err(|e| format!("无法打开备份文件：{e}"))?;
        let mut archive =
            zip::ZipArchive::new(file).map_err(|e| format!("备份文件不是有效的压缩包：{e}"))?;
        let mut total: u64 = 0;
        for index in 0..archive.len() {
            let mut entry = archive
                .by_index(index)
                .map_err(|e| format!("读取压缩包失败：{e}"))?;
            let Some(rel) = entry.enclosed_name() else {
                return Err(format!("压缩包里有不安全的路径：{}", entry.name()));
            };
            let target = dir.join(rel);
            if entry.is_dir() {
                fs::create_dir_all(&target).map_err(|e| format!("创建目录失败：{e}"))?;
                continue;
            }
            total = total.saturating_add(entry.size());
            if total > MAX_IMPORT_BYTES {
                return Err("备份文件解压后过大，已停止导入".into());
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
            }
            let mut bytes = Vec::with_capacity(entry.size() as usize);
            entry
                .read_to_end(&mut bytes)
                .map_err(|e| format!("解压失败：{e}"))?;
            fs::write(&target, bytes).map_err(|e| format!("解压失败：{e}"))?;
        }
        if dir.join(MANIFEST_FILE).is_file() {
            return read_staged(&dir);
        }
        let nested: Vec<PathBuf> = fs::read_dir(&dir)
            .map_err(|e| format!("读取目录失败：{e}"))?
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.join(MANIFEST_FILE).is_file())
            .collect();
        match nested.as_slice() {
            [only] => {
                let inner = only.clone();
                let lifted = staging(base, "import-lift");
                if lifted.exists() {
                    let _ = fs::remove_dir_all(&lifted);
                }
                fs::rename(&inner, &lifted).map_err(|e| format!("整理备份目录失败：{e}"))?;
                fs::remove_dir_all(&dir).map_err(|e| format!("整理备份目录失败：{e}"))?;
                fs::rename(&lifted, &dir).map_err(|e| format!("整理备份目录失败：{e}"))?;
                read_staged(&dir)
            }
            _ => read_staged(&dir),
        }
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&dir);
    }
    result
}

/// 从本机的某份自动 / 手动备份导入：复制到导入临时目录，原备份不动
pub fn import_from_backup_in(base: &Path, name: &str) -> Result<ImportStaging, String> {
    validate_name(name)?;
    let source = base.join(BACKUPS_DIR).join(name);
    if !source.join(MANIFEST_FILE).is_file() {
        return Err(format!("找不到备份：{name}"));
    }
    let dir = staging(base, IMPORT_STAGING);
    reset_dir(&dir)?;
    let result = copy_dir(&source, &dir).and_then(|_| read_staged(&dir));
    if result.is_err() {
        let _ = fs::remove_dir_all(&dir);
    }
    result
}

/// 覆盖：用备份里的图片目录整个替换现有目录（先完整复制到旁边，再交换，复制失败时现有图片不受影响）
fn replace_dir(from: &Path, to: &Path) -> Result<(), String> {
    let incoming = to.with_extension("importing");
    let old = to.with_extension("replaced");
    let _ = fs::remove_dir_all(&incoming);
    let _ = fs::remove_dir_all(&old);
    copy_dir(from, &incoming)?;
    if to.exists() {
        fs::rename(to, &old).map_err(|e| format!("替换图片目录失败：{e}"))?;
    }
    if let Err(e) = fs::rename(&incoming, to) {
        if old.exists() {
            let _ = fs::rename(&old, to);
        }
        return Err(format!("替换图片目录失败：{e}"));
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// 合并：只补上本机没有的图片文件，同名文件保留本机的
fn merge_dir(from: &Path, to: &Path) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(from) else {
        return Ok(());
    };
    fs::create_dir_all(to).map_err(|e| format!("创建目录失败：{e}"))?;
    for entry in entries.flatten() {
        let target = to.join(entry.file_name());
        if entry.path().is_file() && !target.exists() {
            fs::copy(entry.path(), &target).map_err(|e| format!("复制图片失败：{e}"))?;
        }
    }
    Ok(())
}

pub fn import_apply_files_in(
    base: &Path,
    overwrite: bool,
    copies: &[FileCopy],
) -> Result<(), String> {
    let dir = staging(base, IMPORT_STAGING);
    if !dir.join(MANIFEST_FILE).is_file() {
        return Err("导入的临时文件已不存在，请重新导入".into());
    }
    for sub in BACKED_UP_DIRS {
        if overwrite {
            replace_dir(&dir.join(sub), &base.join(sub))?;
        } else {
            merge_dir(&dir.join(sub), &base.join(sub))?;
        }
    }
    for copy in copies {
        check_backed_up_dir(&copy.dir)?;
        validate_name(&copy.from)?;
        validate_name(&copy.to)?;
        let source = dir.join(&copy.dir).join(&copy.from);
        let target = base.join(&copy.dir).join(&copy.to);
        if source.is_file() && !target.exists() {
            fs::create_dir_all(base.join(&copy.dir)).map_err(|e| format!("创建目录失败：{e}"))?;
            fs::copy(&source, &target).map_err(|e| format!("复制图片失败：{e}"))?;
        }
    }
    Ok(())
}

const DATABASE_SIDE_FILES: [&str; 3] = ["", "-wal", "-shm"];

/// 用处理好的导入副本替换主数据库（调用前前端已关闭两边的数据库连接）。
/// 数据库文件和它的 -wal、-shm 一起移动，任一步失败就把原文件放回去。
pub fn import_swap_database_in(base: &Path) -> Result<(), String> {
    let incoming = staging(base, IMPORT_STAGING);
    if !incoming.join(DATABASE_FILE_NAME).is_file() {
        return Err("导入的临时文件已不存在，请重新导入".into());
    }
    let replaced = staging(base, "replaced");
    reset_dir(&replaced)?;
    let name = |suffix: &str| format!("{DATABASE_FILE_NAME}{suffix}");
    let mut moved_out: Vec<String> = Vec::new();
    let restore = |moved: &[String]| {
        for file in moved {
            let _ = fs::rename(replaced.join(file), base.join(file));
        }
    };
    for suffix in DATABASE_SIDE_FILES {
        let file = name(suffix);
        if base.join(&file).exists() {
            if let Err(e) = fs::rename(base.join(&file), replaced.join(&file)) {
                restore(&moved_out);
                return Err(format!("替换数据库失败：{e}"));
            }
            moved_out.push(file);
        }
    }
    let mut moved_in: Vec<String> = Vec::new();
    for suffix in DATABASE_SIDE_FILES {
        let file = name(suffix);
        if incoming.join(&file).exists() {
            if let Err(e) = fs::rename(incoming.join(&file), base.join(&file)) {
                for done in &moved_in {
                    let _ = fs::remove_file(base.join(done));
                }
                restore(&moved_out);
                return Err(format!("替换数据库失败：{e}"));
            }
            moved_in.push(file);
        }
    }
    let _ = fs::remove_dir_all(&replaced);
    Ok(())
}

pub fn import_cleanup_in(base: &Path) -> Result<(), String> {
    match fs::remove_dir_all(staging(base, IMPORT_STAGING)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("清理导入临时文件失败：{e}")),
    }
}

// ---------- 异常退出恢复记录 ----------

fn recovery_path(base: &Path, key: &str) -> Result<PathBuf, String> {
    validate_name(key)?;
    Ok(base
        .join(RECOVERY_DIR)
        .join(format!("{key}.{RECOVERY_EXT}")))
}

pub fn recovery_write_in(base: &Path, key: &str, json: &str) -> Result<(), String> {
    write_atomic(&recovery_path(base, key)?, json.as_bytes())
}

pub fn recovery_remove_in(base: &Path, key: &str) -> Result<(), String> {
    match fs::remove_file(recovery_path(base, key)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除恢复记录失败：{e}")),
    }
}

pub fn recovery_list_in(base: &Path) -> Result<Vec<RecoveryFile>, String> {
    let entries = match fs::read_dir(base.join(RECOVERY_DIR)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("读取恢复记录失败：{e}")),
    };
    let mut result: Vec<RecoveryFile> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension()?.to_str()? != RECOVERY_EXT {
                return None;
            }
            let key = path.file_stem()?.to_str()?.to_string();
            validate_name(&key).ok()?;
            let json = fs::read_to_string(&path).ok()?;
            Some(RecoveryFile { key, json })
        })
        .collect();
    result.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(result)
}

// ---------- 作品导出 ----------

pub fn export_text_file_in(dest: &Path, content: &str) -> Result<(), String> {
    write_atomic(dest, content.as_bytes())
}

// ---------- 命令 ----------

#[tauri::command]
pub fn export_prepare(app: AppHandle) -> Result<String, String> {
    export_prepare_in(&data_dir(&app)?)
}

#[tauri::command]
pub fn export_finalize(
    app: AppHandle,
    manifest_json: String,
    dest_path: String,
) -> Result<(), String> {
    export_finalize_in(&data_dir(&app)?, &manifest_json, Path::new(&dest_path))
}

#[tauri::command]
pub fn import_extract(app: AppHandle, source_path: String) -> Result<ImportStaging, String> {
    import_extract_in(&data_dir(&app)?, Path::new(&source_path))
}

#[tauri::command]
pub fn import_from_backup(app: AppHandle, name: String) -> Result<ImportStaging, String> {
    import_from_backup_in(&data_dir(&app)?, &name)
}

#[tauri::command]
pub fn import_apply_files(
    app: AppHandle,
    overwrite: bool,
    copies: Vec<FileCopy>,
) -> Result<(), String> {
    import_apply_files_in(&data_dir(&app)?, overwrite, &copies)
}

#[tauri::command]
pub fn import_swap_database(app: AppHandle) -> Result<(), String> {
    import_swap_database_in(&data_dir(&app)?)
}

#[tauri::command]
pub fn import_cleanup(app: AppHandle) -> Result<(), String> {
    import_cleanup_in(&data_dir(&app)?)
}

#[tauri::command]
pub fn recovery_write(app: AppHandle, key: String, json: String) -> Result<(), String> {
    recovery_write_in(&data_dir(&app)?, &key, &json)
}

#[tauri::command]
pub fn recovery_remove(app: AppHandle, key: String) -> Result<(), String> {
    recovery_remove_in(&data_dir(&app)?, &key)
}

#[tauri::command]
pub fn recovery_list(app: AppHandle) -> Result<Vec<RecoveryFile>, String> {
    recovery_list_in(&data_dir(&app)?)
}

#[tauri::command]
pub fn export_text_file(dest_path: String, content: String) -> Result<(), String> {
    export_text_file_in(Path::new(&dest_path), &content)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "typing-studio-transfer-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: &Path, bytes: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn export_then_import_round_trip() {
        let base = temp_base("roundtrip");
        write(&base.join("covers/c1.jpg"), b"cover");
        write(&base.join("ielts-images/i1.jpg"), b"image");
        let db = export_prepare_in(&base).unwrap();
        write(Path::new(&db), b"sqlite-copy");
        let dest = base.join("out/my-backup.zip");
        fs::create_dir_all(dest.parent().unwrap()).unwrap();
        export_finalize_in(&base, r#"{"schemaVersion":8}"#, &dest).unwrap();
        assert!(dest.is_file());
        assert!(!staging(&base, EXPORT_STAGING).exists(), "staging removed");

        let other = temp_base("roundtrip-target");
        write(&other.join("covers/c1.jpg"), b"local-cover");
        write(&other.join("covers/local.jpg"), b"local-only");
        let staged = import_extract_in(&other, &dest).unwrap();
        assert_eq!(staged.manifest_json, r#"{"schemaVersion":8}"#);
        assert_eq!(fs::read(&staged.database_path).unwrap(), b"sqlite-copy");

        import_apply_files_in(
            &other,
            false,
            &[FileCopy {
                dir: "covers".into(),
                from: "c1.jpg".into(),
                to: "c1-copy.jpg".into(),
            }],
        )
        .unwrap();
        assert_eq!(
            fs::read(other.join("covers/c1.jpg")).unwrap(),
            b"local-cover"
        );
        assert_eq!(
            fs::read(other.join("covers/c1-copy.jpg")).unwrap(),
            b"cover"
        );
        assert_eq!(
            fs::read(other.join("ielts-images/i1.jpg")).unwrap(),
            b"image"
        );

        import_apply_files_in(&other, true, &[]).unwrap();
        assert_eq!(fs::read(other.join("covers/c1.jpg")).unwrap(), b"cover");
        assert!(
            !other.join("covers/local.jpg").exists(),
            "overwrite replaces"
        );

        import_cleanup_in(&other).unwrap();
        assert!(import_apply_files_in(&other, true, &[]).is_err());
        fs::remove_dir_all(base).ok();
        fs::remove_dir_all(other).ok();
    }

    #[test]
    fn import_rejects_non_backup_and_unsafe_names() {
        let base = temp_base("reject");
        let bad = base.join("bad.zip");
        fs::write(&bad, b"not a zip").unwrap();
        assert!(import_extract_in(&base, &bad).is_err());

        let empty = base.join("empty.zip");
        let mut writer = zip::ZipWriter::new(fs::File::create(&empty).unwrap());
        writer
            .start_file("hello.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"hi").unwrap();
        writer.finish().unwrap();
        let err = import_extract_in(&base, &empty).unwrap_err();
        assert!(err.contains("manifest.json"), "{err}");

        assert!(import_apply_files_in(&base, false, &[]).is_err());
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn import_accepts_one_nested_folder() {
        let base = temp_base("nested");
        let zip_path = base.join("nested.zip");
        let mut writer = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("inner/manifest.json", options).unwrap();
        writer.write_all(b"{}").unwrap();
        writer.start_file("inner/typing_suite.db", options).unwrap();
        writer.write_all(b"db").unwrap();
        writer.finish().unwrap();
        let staged = import_extract_in(&base, &zip_path).unwrap();
        assert_eq!(fs::read(staged.database_path).unwrap(), b"db");
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn import_from_local_backup_copies_it() {
        let base = temp_base("local");
        let backup = base.join(BACKUPS_DIR).join("backup-1");
        write(&backup.join(MANIFEST_FILE), b"{}");
        write(&backup.join(DATABASE_FILE_NAME), b"db");
        let staged = import_from_backup_in(&base, "backup-1").unwrap();
        assert!(staged.database_path.contains("staging"));
        assert!(backup.join(DATABASE_FILE_NAME).is_file(), "original kept");
        assert!(import_from_backup_in(&base, "../x").is_err());
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn swap_replaces_database_and_side_files() {
        let base = temp_base("swap");
        write(&base.join(DATABASE_FILE_NAME), b"old");
        write(&base.join("typing_suite.db-wal"), b"old-wal");
        assert!(import_swap_database_in(&base).is_err(), "nothing staged");
        assert_eq!(fs::read(base.join(DATABASE_FILE_NAME)).unwrap(), b"old");

        let incoming = staging(&base, IMPORT_STAGING);
        write(&incoming.join(DATABASE_FILE_NAME), b"new");
        import_swap_database_in(&base).unwrap();
        assert_eq!(fs::read(base.join(DATABASE_FILE_NAME)).unwrap(), b"new");
        assert!(
            !base.join("typing_suite.db-wal").exists(),
            "old WAL must not be applied to the new database"
        );
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn recovery_records_round_trip() {
        let base = temp_base("recovery");
        assert!(recovery_list_in(&base).unwrap().is_empty());
        recovery_write_in(&base, "novel-chapter-abc", r#"{"a":1}"#).unwrap();
        recovery_write_in(&base, "ielts-essay-content-x", r#"{"b":2}"#).unwrap();
        let list = recovery_list_in(&base).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].key, "novel-chapter-abc");
        recovery_remove_in(&base, "novel-chapter-abc").unwrap();
        recovery_remove_in(&base, "novel-chapter-abc").unwrap();
        assert_eq!(recovery_list_in(&base).unwrap().len(), 1);
        assert!(recovery_write_in(&base, "../evil", "{}").is_err());
        fs::remove_dir_all(base).ok();
    }
}
