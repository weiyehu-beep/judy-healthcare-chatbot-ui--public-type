import { ChatbotUIContext } from "@/context/context";
import useHotkey from "@/lib/hooks/use-hotkey";
import { LLM_LIST } from "@/lib/models/llm/llm-list";
import { cn } from "@/lib/utils";
import {
  IconBolt,
  IconCirclePlus,
  IconPlayerStopFilled,
  IconSend,
  IconPhoto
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

  // “选择附件” input
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 新增：胸片上传 input
  const xrayInputRef = useRef<HTMLInputElement>(null);

  // —— 开关：true = 直接输出模型原文；false = 输出格式化“绿色卡片文本” —— //
  const RAW_MODE = true;

  /* -------- 稳健取 JSON -------- */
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

  /* -------- 上传并返回 s3Uri（优先服务端直传，其次预签名） -------- */
  const uploadAndGetS3Uri = async (file: File): Promise<string> => {
    // A. /api/s3-upload（如果你实现了）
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
    } catch {/* ignore */}

    // B. 预签名直传
    const presignRes = await fetch("/api/s3-presign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        filename: file.name,
        contentType: file.type || "image/jpeg"
      })
    });
    const presign = await fetchJsonOrThrow(presignRes);

    const putRes = await fetch(presign.url, {
      method: "PUT",
      body: file,
      headers: { "content-type": file.type || "image/jpeg" }
    });
    if (!putRes.ok) throw new Error(`S3 PUT failed: HTTP ${putRes.status}`);

    return presign.s3Uri as string;
  };

  /* -------- 统一从 infer 结果里拿概率/阈值/结论（仅在 RAW_MODE=false 用） -------- */
  function extractProbsAndConclusion(infer: any) {
    const probsTop = infer?.probabilities;
    const probsRaw = infer?.raw?.probabilities;
    const scoreTop =
      typeof infer?.score === "number" ? infer.score : undefined;
    const scoreRaw =
      typeof infer?.raw?.score === "number" ? infer.raw.score : undefined;

    // 兼容 prob_pneumonia / prob_normal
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

  /* -------- 上传胸片 → 推理 → 输出 -------- */
  const handleUploadXray = async (file: File) => {
    try {
      toast.loading("上传并推理中…", { id: "xray" });

      const s3Uri = await uploadAndGetS3Uri(file);

      const inferRes = await fetch("/api/infer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ s3Uri, rawOnly: RAW_MODE })
      });
      const infer = await fetchJsonOrThrow(inferRes);

      if (RAW_MODE) {
        const rawText =
          typeof infer?.rawText === "string"
            ? infer.rawText
            : typeof infer?.raw === "string"
            ? infer.raw
            : JSON.stringify(infer?.raw ?? infer, null, 2);

        handleSendMessage(rawText, chatMessages, false);
        toast.success("已输出模型原文", { id: "xray" });
        return;
      }

      // 解析模式
      if (infer?.warning === "unparsed") {
        const rawText =
          typeof infer.raw === "string"
            ? infer.raw
            : JSON.stringify(infer.raw, null, 2);
        handleSendMessage(
          `Automated image assessment (research):\n\n<raw endpoint output>\n${rawText}`,
          chatMessages,
          false
        );
        toast.info("已返回端点原文，便于你查看真实字段", { id: "xray" });
        return;
      }

      const { pP, pN, threshold, conclusion } = extractProbsAndConclusion(infer);
      const reply =
        `Automated image assessment (research): ` +
        `P[PNEUMONIA]=${(pP * 100).toFixed(1)}% | ` +
        `P[NORMAL]=${(pN * 100).toFixed(1)}% | ` +
        `threshold=${threshold.toFixed(2)} → Conclusion: likely ${conclusion}`;

      handleSendMessage(reply, chatMessages, false);
      toast.success("推理完成", { id: "xray" });
    } catch (e: any) {
      toast.error(`推理失败：${e?.message || "unknown error"}`, { id: "xray" });
    }
  };

  /* -------- 聚焦输入框 -------- */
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
      (event.key === "Tab" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown")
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

        <>
          {/* 原附件按钮 */}
          <IconCirclePlus
            className="absolute bottom-[12px] left-3 cursor-pointer p-1 hover:opacity-50"
            size={32}
            onClick={() => fileInputRef.current?.click()}
          />

          <Input
            ref={fileInputRef}
            className="hidden"
            type="file"
            onChange={e => {
              if (!e.target.files) return;
              handleSelectDeviceFile(e.target.files[0]);
            }}
            accept={filesToAccept}
          />

          {/* 新增：胸片上传并推理 */}
          <span
            className="absolute bottom-[12px] left-12 cursor-pointer p-1 hover:opacity-50"
            role="button"
            aria-label="上传胸片并推理"
            onClick={() => xrayInputRef.current?.click()}
          >
            <IconPhoto size={32} />
          </span>

          <Input
            ref={xrayInputRef}
            className="hidden"
            type="file"
            accept="image/*"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handleUploadXray(f);
              e.currentTarget.value = ""; // 允许重复选择同一文件
            }}
          />
        </>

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

        <QuickActions
          onPick={text => {
            handleInputChange(text);
            handleFocusChatInput();
          }}
        />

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
