//! 应用数据目录下的文件操作：封面图片、雅思对话图片、自动备份目录、打开数据文件夹。
//!
//! 数据库文件由 tauri-plugin-sql 放在 `app_config_dir()`，封面、对话图片和备份放在同一目录下，
//! 这样「打开数据文件夹」看到的就是全部数据。所有文件名都经过白名单校验，前端无法借此读写数据目录以外的路径。

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

pub const DATABASE_FILE_NAME: &str = "typing_suite.db";
const COVERS_DIR: &str = "covers";
/// 雅思 AI 对话里附加的图片（计划书 §7.3），随对话永久保存并包含在备份里
const IELTS_IMAGES_DIR: &str = "ielts-images";
/// 备份时一并复制的图片目录
pub const BACKED_UP_DIRS: [&str; 2] = [COVERS_DIR, IELTS_IMAGES_DIR];
pub const BACKUPS_DIR: &str = "backups";
const PARTIAL_SUFFIX: &str = ".partial";
pub const MANIFEST_FILE: &str = "manifest.json";
const MAX_NAME_LEN: usize = 128;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppPaths {
    pub data_dir: String,
    pub database_file: String,
    pub covers_dir: String,
    pub backups_dir: String,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub name: String,
    pub size_bytes: u64,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("无法确定数据目录：{e}"))
}

/// 只允许字母、数字、点、下划线、连字符，且不能以点开头（禁止 `..` 与隐藏文件）。
pub fn validate_name(name: &str) -> Result<(), String> {
    let valid = !name.is_empty()
        && name.len() <= MAX_NAME_LEN
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if valid {
        Ok(())
    } else {
        Err(format!("文件名不合法：{name}"))
    }
}

/// 先写临时文件再改名，避免写到一半断电留下损坏文件。
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("路径没有上级目录")?;
    fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    let tmp = path.with_extension("tmp-write");
    fs::write(&tmp, bytes).map_err(|e| format!("写入文件失败：{e}"))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存文件失败：{e}")
    })
}

pub fn paths_for(base: &Path) -> AppPaths {
    let s = |p: PathBuf| p.to_string_lossy().into_owned();
    AppPaths {
        data_dir: s(base.to_path_buf()),
        database_file: s(base.join(DATABASE_FILE_NAME)),
        covers_dir: s(base.join(COVERS_DIR)),
        backups_dir: s(base.join(BACKUPS_DIR)),
    }
}

fn image_write_in(
    base: &Path,
    dir: &str,
    file_name: &str,
    data_base64: &str,
) -> Result<(), String> {
    validate_name(file_name)?;
    let bytes = BASE64
        .decode(data_base64)
        .map_err(|e| format!("图片数据无效：{e}"))?;
    write_atomic(&base.join(dir).join(file_name), &bytes)
}

fn image_read_in(base: &Path, dir: &str, file_name: &str) -> Result<Option<String>, String> {
    validate_name(file_name)?;
    match fs::read(base.join(dir).join(file_name)) {
        Ok(bytes) => Ok(Some(BASE64.encode(bytes))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取图片失败：{e}")),
    }
}

fn image_delete_in(base: &Path, dir: &str, file_name: &str) -> Result<(), String> {
    validate_name(file_name)?;
    match fs::remove_file(base.join(dir).join(file_name)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除图片失败：{e}")),
    }
}

pub fn cover_write_in(base: &Path, file_name: &str, data_base64: &str) -> Result<(), String> {
    image_write_in(base, COVERS_DIR, file_name, data_base64)
}

pub fn cover_read_in(base: &Path, file_name: &str) -> Result<Option<String>, String> {
    image_read_in(base, COVERS_DIR, file_name)
}

pub fn cover_delete_in(base: &Path, file_name: &str) -> Result<(), String> {
    image_delete_in(base, COVERS_DIR, file_name)
}

pub fn ielts_image_write_in(base: &Path, file_name: &str, data_base64: &str) -> Result<(), String> {
    image_write_in(base, IELTS_IMAGES_DIR, file_name, data_base64)
}

pub fn ielts_image_read_in(base: &Path, file_name: &str) -> Result<Option<String>, String> {
    image_read_in(base, IELTS_IMAGES_DIR, file_name)
}

pub fn ielts_image_delete_in(base: &Path, file_name: &str) -> Result<(), String> {
    image_delete_in(base, IELTS_IMAGES_DIR, file_name)
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.metadata() {
            Ok(meta) if meta.is_dir() => dir_size(&entry.path()),
            Ok(meta) => meta.len(),
            Err(_) => 0,
        })
        .sum()
}

/// 只列出已完成（有 manifest.json）的备份；未完成的 `.partial` 目录不算备份。
pub fn backup_list_in(base: &Path) -> Result<Vec<BackupEntry>, String> {
    let dir = base.join(BACKUPS_DIR);
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("读取备份目录失败：{e}")),
    };
    let mut result: Vec<BackupEntry> = entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let complete = !name.ends_with(PARTIAL_SUFFIX) && path.join(MANIFEST_FILE).is_file();
            complete.then(|| BackupEntry {
                size_bytes: dir_size(&path),
                name,
            })
        })
        .collect();
    result.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(result)
}

/// 建好临时备份目录，返回数据库副本应写入的绝对路径（前端用 `VACUUM INTO` 写入）。
/// 顺带清掉上次中断留下的 `.partial` 目录。
pub fn backup_prepare_in(base: &Path, name: &str) -> Result<String, String> {
    validate_name(name)?;
    let backups = base.join(BACKUPS_DIR);
    fs::create_dir_all(&backups).map_err(|e| format!("创建备份目录失败：{e}"))?;
    if backups.join(name).exists() {
        return Err(format!("备份已存在：{name}"));
    }
    if let Ok(entries) = fs::read_dir(&backups) {
        for entry in entries.flatten() {
            if entry
                .file_name()
                .to_string_lossy()
                .ends_with(PARTIAL_SUFFIX)
            {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    let partial = backups.join(format!("{name}{PARTIAL_SUFFIX}"));
    fs::create_dir_all(&partial).map_err(|e| format!("创建备份目录失败：{e}"))?;
    Ok(partial
        .join(DATABASE_FILE_NAME)
        .to_string_lossy()
        .into_owned())
}

pub fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| format!("创建目录失败：{e}"))?;
    let Ok(entries) = fs::read_dir(from) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target).map_err(|e| format!("复制文件失败：{e}"))?;
        }
    }
    Ok(())
}

/// 复制封面和雅思对话图片、写 manifest，最后把 `.partial` 目录改名为正式备份（改名是完成的标志）。
pub fn backup_finalize_in(base: &Path, name: &str, manifest_json: &str) -> Result<(), String> {
    validate_name(name)?;
    serde_json::from_str::<serde_json::Value>(manifest_json)
        .map_err(|e| format!("备份清单格式错误：{e}"))?;
    let backups = base.join(BACKUPS_DIR);
    let partial = backups.join(format!("{name}{PARTIAL_SUFFIX}"));
    if !partial.join(DATABASE_FILE_NAME).is_file() {
        return Err("数据库副本不存在，备份未完成".into());
    }
    for dir in BACKED_UP_DIRS {
        copy_dir(&base.join(dir), &partial.join(dir))?;
    }
    write_atomic(&partial.join(MANIFEST_FILE), manifest_json.as_bytes())?;
    fs::rename(&partial, backups.join(name)).map_err(|e| format!("完成备份失败：{e}"))
}

pub fn backup_delete_in(base: &Path, name: &str) -> Result<(), String> {
    validate_name(name)?;
    match fs::remove_dir_all(base.join(BACKUPS_DIR).join(name)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除旧备份失败：{e}")),
    }
}

#[tauri::command]
pub fn app_paths(app: AppHandle) -> Result<AppPaths, String> {
    Ok(paths_for(&data_dir(&app)?))
}

#[tauri::command]
pub fn cover_write(app: AppHandle, file_name: String, data_base64: String) -> Result<(), String> {
    cover_write_in(&data_dir(&app)?, &file_name, &data_base64)
}

#[tauri::command]
pub fn cover_read(app: AppHandle, file_name: String) -> Result<Option<String>, String> {
    cover_read_in(&data_dir(&app)?, &file_name)
}

#[tauri::command]
pub fn cover_delete(app: AppHandle, file_name: String) -> Result<(), String> {
    cover_delete_in(&data_dir(&app)?, &file_name)
}

#[tauri::command]
pub fn ielts_image_write(
    app: AppHandle,
    file_name: String,
    data_base64: String,
) -> Result<(), String> {
    ielts_image_write_in(&data_dir(&app)?, &file_name, &data_base64)
}

#[tauri::command]
pub fn ielts_image_read(app: AppHandle, file_name: String) -> Result<Option<String>, String> {
    ielts_image_read_in(&data_dir(&app)?, &file_name)
}

#[tauri::command]
pub fn ielts_image_delete(app: AppHandle, file_name: String) -> Result<(), String> {
    ielts_image_delete_in(&data_dir(&app)?, &file_name)
}

#[tauri::command]
pub fn backup_list(app: AppHandle) -> Result<Vec<BackupEntry>, String> {
    backup_list_in(&data_dir(&app)?)
}

#[tauri::command]
pub fn backup_prepare(app: AppHandle, name: String) -> Result<String, String> {
    backup_prepare_in(&data_dir(&app)?, &name)
}

#[tauri::command]
pub fn backup_finalize(app: AppHandle, name: String, manifest_json: String) -> Result<(), String> {
    backup_finalize_in(&data_dir(&app)?, &name, &manifest_json)
}

#[tauri::command]
pub fn backup_delete(app: AppHandle, name: String) -> Result<(), String> {
    backup_delete_in(&data_dir(&app)?, &name)
}

#[tauri::command]
pub fn open_data_dir(app: AppHandle) -> Result<(), String> {
    let dir = data_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| format!("无法打开数据文件夹：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "typing-studio-files-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_path_traversal_and_odd_names() {
        for bad in [
            "",
            "..",
            "../x.db",
            "a/b",
            "a\\b",
            ".hidden",
            "封面.jpg",
            "a b",
        ] {
            assert!(validate_name(bad).is_err(), "{bad} should be rejected");
        }
        assert!(validate_name("cover-abc_1.jpg").is_ok());
        assert!(validate_name(&"a".repeat(MAX_NAME_LEN + 1)).is_err());
    }

    #[test]
    fn cover_round_trip_and_delete_is_idempotent() {
        let base = temp_base("cover");
        let data = BASE64.encode([1u8, 2, 3, 255]);
        cover_write_in(&base, "c1.jpg", &data).unwrap();
        assert_eq!(cover_read_in(&base, "c1.jpg").unwrap(), Some(data));
        cover_delete_in(&base, "c1.jpg").unwrap();
        cover_delete_in(&base, "c1.jpg").unwrap();
        assert_eq!(cover_read_in(&base, "c1.jpg").unwrap(), None);
        assert!(cover_write_in(&base, "../evil.jpg", "AAAA").is_err());
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn ielts_images_live_in_their_own_directory() {
        let base = temp_base("ielts");
        let data = BASE64.encode([7u8, 8, 9]);
        ielts_image_write_in(&base, "img-1.jpg", &data).unwrap();
        assert!(base.join(IELTS_IMAGES_DIR).join("img-1.jpg").is_file());
        assert_eq!(cover_read_in(&base, "img-1.jpg").unwrap(), None);
        assert_eq!(ielts_image_read_in(&base, "img-1.jpg").unwrap(), Some(data));
        ielts_image_delete_in(&base, "img-1.jpg").unwrap();
        ielts_image_delete_in(&base, "img-1.jpg").unwrap();
        assert_eq!(ielts_image_read_in(&base, "img-1.jpg").unwrap(), None);
        assert!(ielts_image_write_in(&base, "../covers/x.jpg", "AAAA").is_err());
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn backup_lifecycle_only_lists_finalized_backups() {
        let base = temp_base("backup");
        cover_write_in(&base, "c1.jpg", &BASE64.encode([9u8; 4])).unwrap();
        ielts_image_write_in(&base, "img-1.jpg", &BASE64.encode([5u8; 4])).unwrap();
        let name = "backup-2026-12-11-090000-app0.2.0-schema2";

        let db_path = backup_prepare_in(&base, name).unwrap();
        assert!(backup_list_in(&base).unwrap().is_empty());
        assert!(
            backup_finalize_in(&base, name, "{}").is_err(),
            "no db copy yet"
        );

        fs::write(&db_path, b"sqlite").unwrap();
        backup_finalize_in(&base, name, r#"{"schemaVersion":2}"#).unwrap();

        let list = backup_list_in(&base).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, name);
        let done = base.join(BACKUPS_DIR).join(name);
        assert!(done.join(COVERS_DIR).join("c1.jpg").is_file());
        assert!(done.join(IELTS_IMAGES_DIR).join("img-1.jpg").is_file());
        assert!(done.join(MANIFEST_FILE).is_file());
        assert!(backup_prepare_in(&base, name).is_err(), "no overwrite");

        backup_delete_in(&base, name).unwrap();
        assert!(backup_list_in(&base).unwrap().is_empty());
        fs::remove_dir_all(base).ok();
    }

    #[test]
    fn prepare_cleans_stale_partial_directories() {
        let base = temp_base("stale");
        backup_prepare_in(&base, "backup-old").unwrap();
        backup_prepare_in(&base, "backup-new").unwrap();
        let backups = base.join(BACKUPS_DIR);
        assert!(!backups.join("backup-old.partial").exists());
        assert!(backups.join("backup-new.partial").exists());
        fs::remove_dir_all(base).ok();
    }
}
