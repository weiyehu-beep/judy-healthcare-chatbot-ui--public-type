"use client";

import { useParams, useRouter } from "next/navigation";
import {
  IconAdjustmentsHorizontal,
  IconBolt,
  IconBooks,
  IconFile,
  IconMessage,
  IconPencil,
  IconRobotFace,
  IconSparkles,
  IconUserPlus,
  IconUsers
} from "@tabler/icons-react";
import { FC } from "react";
import { TabsList } from "../ui/tabs";
import { WithTooltip } from "../ui/with-tooltip";
import { ProfileSettings } from "../utility/profile-settings";
import { SidebarSwitchItem } from "./sidebar-switch-item";
import type { ContentType } from "@/types";

export const SIDEBAR_ICON_SIZE = 28;

interface SidebarSwitcherProps {
  onContentTypeChange: (contentType: ContentType) => void;
}

export const SidebarSwitcher: FC<SidebarSwitcherProps> = ({
  onContentTypeChange,
}) => {
  const router = useRouter();
  const { locale } = useParams() as { locale?: string };
  const prefix = locale ? `/${locale}` : "";

  const goCreate = () => router.push(`${prefix}/patients/new`);
  const goManage = () => router.push(`${prefix}/patients`);

  return (
    <div className="flex h-full flex-col justify-between border-r-2 pb-5 bg-background">
      {/* 把行数 +2：多放一个 Create 和一个 Manage */}
      <TabsList className="grid grid-rows-10 h-[640px] bg-background">
        <SidebarSwitchItem icon={<IconMessage size={SIDEBAR_ICON_SIZE} />} contentType="chats" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconAdjustmentsHorizontal size={SIDEBAR_ICON_SIZE} />} contentType="presets" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconPencil size={SIDEBAR_ICON_SIZE} />} contentType="prompts" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconSparkles size={SIDEBAR_ICON_SIZE} />} contentType="models" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconFile size={SIDEBAR_ICON_SIZE} />} contentType="files" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconBooks size={SIDEBAR_ICON_SIZE} />} contentType="collections" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconRobotFace size={SIDEBAR_ICON_SIZE} />} contentType="assistants" onContentTypeChange={onContentTypeChange}/>
        <SidebarSwitchItem icon={<IconBolt size={SIDEBAR_ICON_SIZE} />} contentType="tools" onContentTypeChange={onContentTypeChange}/>

        {/* Create Patient */}
        <WithTooltip
          display={<div>Create Patient</div>}
          trigger={
            <button
              onClick={goCreate}
              aria-label="Create Patient"
              className="inline-flex h-12 items-center justify-center rounded-md hover:bg-muted transition"
            >
              <IconUserPlus size={SIDEBAR_ICON_SIZE} />
            </button>
          }
        />

        {/* Manage Patients */}
        <WithTooltip
          display={<div>Manage Patients</div>}
          trigger={
            <button
              onClick={goManage}
              aria-label="Manage Patients"
              className="inline-flex h-12 items-center justify-center rounded-md hover:bg-muted transition"
            >
              <IconUsers size={SIDEBAR_ICON_SIZE} />
            </button>
          }
        />
      </TabsList>

      <div className="flex flex-col items-center space-y-4 pt-4">
        <WithTooltip display={<div>Profile Settings</div>} trigger={<ProfileSettings />} />
      </div>
    </div>
  );
};
