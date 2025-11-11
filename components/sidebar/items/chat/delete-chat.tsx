import { useChatHandler } from "@/components/chat/chat-hooks/use-chat-handler";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger
} from "@/components/ui/dialog";
import { ChatbotUIContext } from "@/context/context";
import { deleteChat } from "@/db/chats";
import useHotkey from "@/lib/hooks/use-hotkey";
import { Tables } from "@/supabase/types";
import { IconTrash, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { FC, useContext, useMemo, useRef, useState } from "react";

interface DeleteChatProps {
  chat: Tables<"chats">;
}

function isLikelyJSON(str?: string | null) {
  if (!str) return false;
  const s = str.trim();
  if (!(s.startsWith("{") || s.startsWith("["))) return false;
  try { JSON.parse(s); return true; } catch { return false; }
}

function safePrettyJSON(input: unknown) {
  try {
    const obj = typeof input === "string" ? JSON.parse(input) : input;
    return JSON.stringify(obj, null, 2);
  } catch {
    return String(input ?? "");
  }
}

function getDisplayTitle(raw?: string | null) {
  if (!raw) return "Delete chat";
  if (isLikelyJSON(raw)) return "Delete chat"; // 不用 JSON 当标题
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length > 60 ? clean.slice(0, 57) + "..." : clean;
}

export const DeleteChat: FC<DeleteChatProps> = ({ chat }) => {
  useHotkey("Backspace", () => setShowChatDialog(true));

  const { setChats } = useContext(ChatbotUIContext);
  const { handleNewChat } = useChatHandler();

  const buttonRef = useRef<HTMLButtonElement>(null);
  const [showChatDialog, setShowChatDialog] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const titleText = useMemo(() => getDisplayTitle(chat?.name), [chat?.name]);
  const jsonDetails = useMemo(
    () => (isLikelyJSON(chat?.name) ? safePrettyJSON(chat?.name) : ""),
    [chat?.name]
  );

  const handleDeleteChat = async () => {
    await deleteChat(chat.id);
    setChats(prev => prev.filter(c => c.id !== chat.id));
    setShowChatDialog(false);
    handleNewChat();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") buttonRef.current?.click();
  };

  return (
    <Dialog open={showChatDialog} onOpenChange={setShowChatDialog}>
      <DialogTrigger asChild>
        <IconTrash className="hover:opacity-50" size={18} />
      </DialogTrigger>

      <DialogContent
        onKeyDown={handleKeyDown}
        className="max-w-md break-words"  // 关键：限制宽度并允许断行
      >
        <DialogHeader>
          <DialogTitle className="truncate">{titleText}</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete this chat? This action cannot be undone.
          </DialogDescription>
        </DialogHeader>

        {/* 仅当 name 是 JSON 时，提供可折叠详情 */}
        {jsonDetails && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setShowDetails(v => !v)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {showDetails ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
              {showDetails ? "Hide details" : "View details"}
            </button>
            {showDetails && (
              <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-muted p-3 text-xs leading-relaxed">
                {jsonDetails}
              </pre>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => setShowChatDialog(false)}>
            Cancel
          </Button>
          <Button ref={buttonRef} variant="destructive" onClick={handleDeleteChat}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
