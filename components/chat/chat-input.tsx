"use client";

import { ChatbotUIContext } from "@/context/context";
import useHotkey from "@/lib/hooks/use-hotkey";
import { LLM_LIST } from "@/lib/models/llm/llm-list";
import { cn } from "@/lib/utils";
import {
  IconBolt,
  IconCirclePlus,
  IconPlayerStopFilled,
  IconSend
} from "@tabler/icons-react";
import Image from "next/image";
import { FC, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Input } from "../ui/input";
import { TextareaAutosize } from "../ui/textarea-autosize";
import { ChatCommandInput } from "./chat-command-input";
import { ChatFilesDisplay } from "./chat-files-display";
import { useChatHandler } from "./chat-hooks/use-chat-handler";
import { useChatHistoryHandler } from "./chat-hooks/use-chat-history";
import { usePromptAndCommand } from "./chat-hooks/use-prompt-and-command";
import { useSelectFileHandler } from "./chat-hooks/use-select-file-handler";
import { QuickActions } from "./quick-actions";

interface ChatInputProps {}

export const ChatInput: FC<ChatInputProps> = ({}) => {
  const { t } = useTranslation();

  useHotkey("l", () => {
    handleFocusChatInput();
  });

  const [isTyping, setIsTyping] = useState<boolean>(false);

  const {
    isAssistantPickerOpen,
    focusAssistant,
    setFocusAssistant,
    userInput,
    chatMessages,
    isGenerating,
    selectedPreset,
    selectedAssistant,
    focusPrompt,
    setFocusPrompt,
    focusFile,
    focusTool,
    setFocusTool,
    isToolPickerOpen,
    isPromptPickerOpen,
    setIsPromptPickerOpen,
    isFilePickerOpen,
    setFocusFile,
    chatSettings,
    selectedTools,
    setSelectedTools,
    assistantImages
  } = useContext(ChatbotUIContext);

  const {
    chatInputRef,
    handleSendMessage,
    handleStopMessage,
    handleFocusChatInput
  } = useChatHandler();

  const { handleInputChange } = usePromptAndCommand();
  const { filesToAccept, handleSelectDeviceFile } = useSelectFileHandler();

  const {
    setNewMessageContentToNextUserMessage,
    setNewMessageContentToPreviousUserMessage
  } = useChatHistoryHandler();

  // 原“选择附件” input（保留）
  const fileInputRef = useRef<HTMLInputElement>(null);

  // —— 开关：true = 输出端点原文；false = 输出解析简报
  const RAW_MODE = true;

  /* ----------------------- 通用工具 ----------------------- */

  const fetchJsonOrThrow = async (res: Response) => {
    const text = await res.text();
    let json: any = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(text || `HTTP ${res.status}`);
      }
    }
    if (!res.ok) throw new Error(json?.error || text || `HTTP ${res.status}`);
    return json;
  };

  const uploadAndGetS3Uri = async (file: File): Promise<string> => {
    // A. server 直传（可选）
    try {
      const fd = new FormData();
      fd.append("file", file);
      const upRes = await fetch("/api/s3-upload", { method: "POST", body: fd });
      if (upRes.ok) {
        const up = await fetchJsonOrThrow(upRes);
        if (up?.s3Uri) return up.s3Uri as string;
      } else if (upRes.status !== 404) {
        await fetchJsonOrThrow(upRes);
      }
    } catch (e) {
      console.warn("s3-upload 直传失败，尝试预签名：", e);
    }

    // B. 预签名上传
    const presignRes = await fetch("/api/s3-presign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        filename: file.name,
        contentType: file.type || "application/octet-stream"
      })
    });
    const presign = await fetchJsonOrThrow(presignRes);

    const putRes = await fetch(presign.url, {
      method: "PUT",
      body: file,
      headers: { "content-type": file.type || "application/octet-stream" }
    });
    if (!putRes.ok) throw new Error(`S3 PUT failed: HTTP ${putRes.status}`);

    return presign.s3Uri as string;
  };

  function extractProbsAndConclusion(infer: any) {
    const probsTop = infer?.probabilities;
    const probsRaw = infer?.raw?.probabilities;
    const scoreTop =
      typeof infer?.score === "number" ? infer.score : undefined;
    const scoreRaw =
      typeof infer?.raw?.score === "number" ? infer.raw.score : undefined;

    const pP =
      typeof probsTop?.PNEUMONIA === "number"
        ? probsTop.PNEUMONIA
        : typeof probsRaw?.PNEUMONIA === "number"
        ? probsRaw.PNEUMONIA
        : typeof infer?.prob_pneumonia === "number"
        ? infer.prob_pneumonia
        : typeof infer?.raw?.prob_pneumonia === "number"
        ? infer.raw.prob_pneumonia
        : scoreTop ?? scoreRaw ?? 0;

    const pN =
      typeof probsTop?.NORMAL === "number"
        ? probsTop.NORMAL
        : typeof probsRaw?.NORMAL === "number"
        ? probsRaw.NORMAL
        : typeof infer?.prob_normal === "number"
        ? infer.prob_normal
        : typeof infer?.raw?.prob_normal === "number"
        ? infer.raw.prob_normal
        : Math.max(0, 1 - (Number(pP) || 0));

    const threshold =
      typeof infer?.threshold === "number"
        ? infer.threshold
        : typeof infer?.raw?.threshold === "number"
        ? infer.raw.threshold
        : 0.76;

    const conclusion = (Number(pP) || 0) >= threshold ? "PNEUMONIA" : "NORMAL";

    return { pP: Number(pP) || 0, pN: Number(pN) || 0, threshold, conclusion };
  }

  /* ----------------------- 推理入口 ----------------------- */

  // 胸片：上传 → /api/infer
  const handleUploadXray = async (file: File) => {
    console.log("🔥 handleUploadXray:", file.name, file.type, file.size);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);

    try {
      toast.loading("uploading X-ray image and predicting…", { id: "xray" });

      let s3Uri: string | null = null;

      try {
        s3Uri = await uploadAndGetS3Uri(file);
      } catch (err) {
        console.warn("S3 失败，改用直接上传到 /api/infer：", err);
      }

      let inferRes: Response;
      if (s3Uri) {
        inferRes = await fetch("/api/infer?type=image", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            s3Uri,
            filename: file.name,
            mime: file.type || "image/jpeg",
            rawOnly: RAW_MODE
          }),
          signal: controller.signal
        });
      } else {
        const fd = new FormData();
        fd.append("file", file, file.name);
        fd.append("rawOnly", String(RAW_MODE));
        inferRes = await fetch("/api/infer?type=image", {
          method: "POST",
          body: fd,
          signal: controller.signal
        });
      }

      const infer = await fetchJsonOrThrow(inferRes);

      if (RAW_MODE) {
        const rawText =
          typeof infer?.rawText === "string"
            ? infer.rawText
            : typeof infer?.raw === "string"
            ? infer.raw
            : JSON.stringify(infer?.raw ?? infer, null, 2);
        handleSendMessage(rawText, chatMessages, false);
        toast.success("show results", { id: "xray" });
        return;
      }

      const { pP, pN, threshold, conclusion } = extractProbsAndConclusion(infer);
      const reply =
        `Automated image assessment (research): ` +
        `P[PNEUMONIA]=${(pP * 100).toFixed(1)}% | ` +
        `P[NORMAL]=${(pN * 100).toFixed(1)}% | ` +
        `threshold=${threshold.toFixed(2)} → Conclusion: likely ${conclusion}`;
      handleSendMessage(reply, chatMessages, false);
      toast.success("predict complete", { id: "xray" });
    } catch (e: any) {
      const msg = e?.name === "AbortError" ? "请求超时，请重试" : e?.message || "unknown error";
      toast.error(`predict fail：${msg}`, { id: "xray" });
    } finally {
      clearTimeout(timeout);
    }
  };

  // CSV：上传 → /api/infer?type=csv（内部会转发到 v1 或 sagemaker）
  const handleUploadCSV = async (file: File) => {
    console.log("🔥 handleUploadCSV:", file.name, file.type, file.size);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);

    try {
      toast.loading("uploading CSV and predicting…", { id: "csv" });

      let s3Uri: string | null = null;

      try {
        s3Uri = await uploadAndGetS3Uri(file);
      } catch (err) {
        console.warn("S3 失败，改用直接上传到 /api/infer：", err);
      }

      let inferRes: Response;
      if (s3Uri) {
        inferRes = await fetch("/api/infer?type=csv", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            s3Uri,
            filename: file.name,
            mime: file.type || "text/csv",
            rawOnly: RAW_MODE
          }),
          signal: controller.signal
        });
      } else {
        const fd = new FormData();
        fd.append("file", file, file.name);
        fd.append("rawOnly", String(RAW_MODE));
        inferRes = await fetch("/api/infer?type=csv", {
          method: "POST",
          body: fd,
          signal: controller.signal
        });
      }

      const infer = await fetchJsonOrThrow(inferRes);

      if (RAW_MODE) {
        const rawText =
          typeof infer?.rawText === "string"
            ? infer.rawText
            : typeof infer?.raw === "string"
            ? infer.raw
            : JSON.stringify(infer?.raw ?? infer, null, 2);
        handleSendMessage(rawText, chatMessages, false);
        toast.success("show results", { id: "csv" });
        return;
      }

      const text =
        typeof infer?.summary === "string"
          ? infer.summary
          : JSON.stringify(infer, null, 2);
      handleSendMessage(`CSV inference result:\n${text}`, chatMessages, false);
      toast.success("predict complete", { id: "csv" });
    } catch (e: any) {
      const msg = e?.name === "AbortError" ? "请求超时，请重试" : e?.message || "unknown error";
      toast.error(`推理失败：${msg}`, { id: "csv" });
    } finally {
      clearTimeout(timeout);
    }
  };

  // Patient JSON：上传 → /api/rpredict-v2（v2）
  // Patient JSON/CSV：上传 → /api/rpredict-v2，并把结果写入聊天
const handleUploadPatient = async (file: File) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    toast.loading("upload Patient information and predict…", { id: "patient" });

    // 允许 JSON 或 CSV
    const ext = file.name.split(".").pop()?.toLowerCase();
    let payload: any;

    if (ext === "csv" || file.type.includes("csv")) {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter(Boolean);
      const headers = lines[0].split(",").map(h => h.trim());
      const rows = lines.slice(1).map(line => {
        const vals = line.split(",");
        const obj: Record<string, any> = {};
        headers.forEach((h, i) => {
          const v = (vals[i] ?? "").trim();
          if (/^(true|false)$/i.test(v)) obj[h] = /^true$/i.test(v);
          else if (v === "" || /^null$/i.test(v)) obj[h] = null;
          else if (!isNaN(Number(v))) obj[h] = Number(v);
          else obj[h] = v;
        });
        return obj;
      });
      payload = rows.length === 1 ? rows[0] : rows;
    } else {
      const text = await file.text();
      payload = JSON.parse(text);
    }

    const res = await fetch("/api/rpredict-v2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const text = await res.text();
    let data: any; try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!res.ok) throw new Error(data?.error || res.statusText);

    // ✅ 写回聊天窗口
    const pretty = typeof data === "string" ? data : JSON.stringify(data, null, 2);
    handleSendMessage(`Patient information prediction:\n${pretty}`, chatMessages, false);

    toast.success("Patient model", { id: "patient" });
  } catch (e: any) {
    const msg = e?.name === "AbortError" ? "请求超时，请重试" : e?.message || "unknown error";
    toast.error(`推理失败：${msg}`, { id: "patient" });
  } finally {
    clearTimeout(timeout);
  }
};


  /* ----------------------- 其它交互 ----------------------- */

  useEffect(() => {
    setTimeout(() => {
      handleFocusChatInput();
    }, 200);
  }, [selectedPreset, selectedAssistant]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!isTyping && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      setIsPromptPickerOpen(false);
      handleSendMessage(userInput, chatMessages, false);
    }

    if (
      isPromptPickerOpen ||
      isFilePickerOpen ||
      isToolPickerOpen ||
      isAssistantPickerOpen
    ) {
      if (
        event.key === "Tab" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown"
      ) {
        event.preventDefault();
        if (isPromptPickerOpen) setFocusPrompt(!focusPrompt);
        if (isFilePickerOpen) setFocusFile(!focusFile);
        if (isToolPickerOpen) setFocusTool(!focusTool);
        if (isAssistantPickerOpen) setFocusAssistant(!focusAssistant);
      }
    }

    if (event.key === "ArrowUp" && event.shiftKey && event.ctrlKey) {
      event.preventDefault();
      setNewMessageContentToPreviousUserMessage();
    }

    if (event.key === "ArrowDown" && event.shiftKey && event.ctrlKey) {
      event.preventDefault();
      setNewMessageContentToNextUserMessage();
    }

    if (
      isAssistantPickerOpen &&
      (event.key === "Tab" || event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      event.preventDefault();
      setFocusAssistant(!focusAssistant);
    }
  };

  const handlePaste = (event: React.ClipboardEvent) => {
    const imagesAllowed = LLM_LIST.find(
      llm => llm.modelId === chatSettings?.model
    )?.imageInput;

    const items = event.clipboardData.items;
    for (const item of items) {
      if (item.type.indexOf("image") === 0) {
        if (!imagesAllowed) {
          toast.error(
            `Images are not supported for this model. Use models like GPT-4 Vision instead.`
          );
          return;
        }
        const file = item.getAsFile();
        if (!file) return;
        handleSelectDeviceFile(file);
      }
    }
  };

  /* ----------------------- UI ----------------------- */

  return (
    <>
      <div className="flex flex-col flex-wrap justify-center gap-2">
        <ChatFilesDisplay />

        {selectedTools &&
          selectedTools.map((tool, index) => (
            <div
              key={index}
              className="flex justify-center"
              onClick={() =>
                setSelectedTools(
                  selectedTools.filter(
                    selectedTool => selectedTool.id !== tool.id
                  )
                )
              }
            >
              <div className="flex cursor-pointer items-center justify-center space-x-1 rounded-lg bg-purple-600 px-3 py-1 hover:opacity-50">
                <IconBolt size={20} />
                <div>{tool.name}</div>
              </div>
            </div>
          ))}

        {selectedAssistant && (
          <div className="border-primary mx-auto flex w-fit items-center space-x-2 rounded-lg border p-1.5">
            {selectedAssistant.image_path && (
              <Image
                className="rounded"
                src={
                  assistantImages.find(
                    img => img.path === selectedAssistant.image_path
                  )?.base64
                }
                width={28}
                height={28}
                alt={selectedAssistant.name}
              />
            )}
            <div className="text-sm font-bold">
              Talking to {selectedAssistant.name}
            </div>
          </div>
        )}
      </div>

      <div className="border-input relative mt-3 flex min-h-[60px] w-full items-center justify-center rounded-xl border-2">
        <div className="absolute bottom-[76px] left-0 max-h-[300px] w-full overflow-auto rounded-xl dark:border-none">
          <ChatCommandInput />
        </div>

        {/* 左侧：原附件按钮（保留） */}
        <IconCirclePlus
          className="absolute bottom-[12px] left-3 cursor-pointer p-1 hover:opacity-50"
          size={32}
          onClick={() => fileInputRef.current?.click()}
        />

        <Input
          ref={fileInputRef}
          className="hidden"
          type="file"
          onChange={(e) => {
            if (!e.target.files) return;
            handleSelectDeviceFile(e.target.files[0]);
          }}
          accept={filesToAccept}
        />

        {/* 中间：文本输入 */}
        <TextareaAutosize
          textareaRef={chatInputRef}
          className="ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring text-md flex w/full resize-none rounded-md border-none bg-transparent px-14 py-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          placeholder={t("input.placeholder")}
          onValueChange={handleInputChange}
          value={userInput}
          minRows={1}
          maxRows={18}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCompositionStart={() => setIsTyping(true)}
          onCompositionEnd={() => setIsTyping(false)}
        />

        {/* 右侧：快捷胶囊按钮（含胸片 / CSV / Patient JSON） */}
        <QuickActions
          onUploadImage={handleUploadXray}
          onUploadCSV={handleUploadCSV}
          onUploadPatient={handleUploadPatient}
          onAppendMessage={(txt) => handleSendMessage(txt, chatMessages, false)}
        />

        {/* 右下角：发送/停止 */}
        <div className="absolute bottom-[14px] right-3 cursor-pointer hover:opacity-50">
          {isGenerating ? (
            <IconPlayerStopFilled
              className="hover:bg-background animate-pulse rounded bg-transparent p-1"
              onClick={handleStopMessage}
              size={30}
            />
          ) : (
            <IconSend
              className={cn(
                "bg-primary text-secondary rounded p-1",
                !userInput && "cursor-not-allowed opacity-50"
              )}
              onClick={() => {
                if (!userInput) return;
                handleSendMessage(userInput, chatMessages, false);
              }}
              size={30}
            />
          )}
        </div>
      </div>
    </>
  );
};
