"use client";

import { ContentType } from "@/types";
import {
  IconAdjustmentsHorizontal,
  IconBolt,
  IconBooks,
  IconFile,
  IconMessage,
  IconPencil,
  IconRobotFace,
  IconSparkles,
  IconUserPlus
} from "@tabler/icons-react";
import { FC } from "react";
import { TabsList } from "../ui/tabs";
import { WithTooltip } from "../ui/with-tooltip";
import { ProfileSettings } from "../utility/profile-settings";
import { SidebarSwitchItem } from "./sidebar-switch-item";

export const SIDEBAR_ICON_SIZE = 28;

interface SidebarSwitcherProps {
  onContentTypeChange: (contentType: ContentType) => void;
}

export const SidebarSwitcher: FC<SidebarSwitcherProps> = ({
  onContentTypeChange,
}) => {
  return (
    <div className="flex h-full flex-col justify-between border-r-2 pb-5 bg-background">
      {/* 顶部 Tabs 区域 */}
      <TabsList className="grid grid-rows-8 h-[520px] bg-background">
        <SidebarSwitchItem
          icon={<IconMessage size={SIDEBAR_ICON_SIZE} />}
          contentType="chats"
          onContentTypeChange={onContentTypeChange}
        />

        <SidebarSwitchItem
          icon={<IconAdjustmentsHorizontal size={SIDEBAR_ICON_SIZE} />}
          contentType="presets"
          onContentTypeChange={onContentTypeChange}
        />

        <SidebarSwitchItem
          icon={<IconPencil size={SIDEBAR_ICON_SIZE} />}
          contentType="prompts"
          onContentTypeChange={onContentTypeChange}
        />

        <SidebarSwitchItem
          icon={<IconSparkles size={SIDEBAR_ICON_SIZE} />}
          contentType="models"
          onContentTypeChange={onContentTypeChange}
        />

        <SidebarSwitchItem
          icon={<IconFile size={SIDEBAR_ICON_SIZE} />}
          contentType="files"
          onContentTypeChange={onContentTypeChange}
        />

        <SidebarSwitchItem
          icon={<IconBooks size={SIDEBAR_ICON_SIZE} />}
          contentType="collections"
          onContentTypeChange={onContentTypeChange}
        />

        <SidebarSwitchItem
          icon={<IconRobotFace size={SIDEBAR_ICON_SIZE} />}
          contentType="assistants"
          onContentTypeChange={onContentTypeChange}
        />

        {/* ✅ 新增 Patient 按钮（与上方按钮一致） */}
        <SidebarSwitchItem
          icon={<IconUserPlus size={SIDEBAR_ICON_SIZE} />}
          contentType="patients"
          onContentTypeChange={onContentTypeChange}
        />
      </TabsList>

      {/* 底部 Profile Settings */}
      <div className="flex flex-col items-center space-y-4 pt-4">
        <WithTooltip
          display={<div>Profile Settings</div>}
          trigger={<ProfileSettings />}
        />
      </div>
    </div>
  );
};
