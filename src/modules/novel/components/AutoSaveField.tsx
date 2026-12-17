import { useEffect, useRef, useState } from "react";
import { showToast } from "../../../shared/components/feedback/feedbackStore";
import { AUTOSAVE_DELAY_MS } from "../constants";
import { createFieldSaver, type FieldSaver } from "../logic/fieldSaver";

interface AutoSaveFieldProps {
  label: string;
  value: string;
  onSave: (value: string) => Promise<void>;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
}

/**
 * 小说信息里的输入框：停止输入 1 秒或失焦时保存（§10：所有输入自动保存）。拼音组合期间不保存。
 * 关闭窗口、离开工作台前由 flushAllFieldSavers 强制写入，见 useSaveBeforeLeave。
 */
export function AutoSaveField({
  label,
  value,
  onSave,
  multiline = false,
  rows = 3,
  placeholder,
}: AutoSaveFieldProps) {
  const [draft, setDraft] = useState(value);
  const composingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const saverRef = useRef<FieldSaver | null>(null);
  const lastValueRef = useRef(value);

  const getSaver = (): FieldSaver => {
    saverRef.current ??= createFieldSaver({
      label,
      initialValue: lastValueRef.current,
      save: (next) => onSaveRef.current(next),
    });
    return saverRef.current;
  };

  useEffect(() => {
    if (value !== lastValueRef.current) {
      lastValueRef.current = value;
      getSaver().reset(value);
      setDraft(value);
    }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const save = () => {
    clearTimer();
    getSaver()
      .flush()
      .catch((error: unknown) => {
        showToast(
          `「${label}」保存失败：${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
      });
  };

  useEffect(() => {
    const saver = getSaver();
    return () => {
      clearTimer();
      saver.detach().catch((error: unknown) => {
        showToast(
          `「${label}」保存失败，关闭或离开前会再次尝试：${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
      });
      saverRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChange = (next: string) => {
    getSaver().setDraft(next);
    setDraft(next);
    clearTimer();
    timerRef.current = setTimeout(() => {
      if (!composingRef.current) save();
    }, AUTOSAVE_DELAY_MS);
  };

  const common = {
    value: draft,
    placeholder,
    onChange: (event: { target: { value: string } }) => handleChange(event.target.value),
    onBlur: save,
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: () => {
      composingRef.current = false;
    },
  };

  return (
    <label className="info-field">
      <span>{label}</span>
      {multiline ? <textarea rows={rows} {...common} /> : <input {...common} />}
    </label>
  );
}
