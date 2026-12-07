import {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";

import type { StatusSnapshot } from "../../domain/entities/status-snapshot.ts";
import type { StatusView } from "../../domain/entities/status-view.ts";
import type { StatusRendererPort } from "../../domain/ports/status-renderer.ts";
import {
  displayWidth,
  formatMilliseconds,
  packEntries,
  progressBar,
} from "../../domain/services/format.ts";
import {
  buildStatusPanel,
  type PanelResourceRow,
  type PanelServiceUnit,
  type StatusPanel,
  type StatusPanelOptions,
} from "../../domain/services/status-panel.ts";
import { levelMark, stateMark } from "../../domain/services/thresholds.ts";

export const MAX_TEXT_DISPLAY_CHARS = 4000;

export const MAX_COMPONENTS = 40;

export const MAX_LINE_WIDTH = 60;

export const MAX_RESOURCE_ROW_WIDTH = 72;

export type StatusRendererOptions = StatusPanelOptions;

export function createStatusRenderer(options: StatusRendererOptions): StatusRendererPort {
  return {
    render: (snapshot) => renderStatusView(snapshot, options),
  };
}

export function renderStatusView(
  snapshot: StatusSnapshot,
  options: StatusRendererOptions,
): StatusView {
  const panel = buildStatusPanel(snapshot, options);
  const blocks = [
    renderResources(panel, options.display.progressBarBlocks),
    renderServices(panel, options.display.showGroups),
    renderWebsites(panel),
    renderNetwork(panel),
    renderFail2ban(panel),
    renderFooter(panel),
  ].filter((block): block is string => block !== null && block !== "");

  return {
    blocks: blocks.map(truncate),
    level: panel.level,
    accentColor: panel.accentColor,
  };
}

function truncate(block: string): string {
  return block.length <= MAX_TEXT_DISPLAY_CHARS
    ? block
    : `${block.slice(0, MAX_TEXT_DISPLAY_CHARS - 1)}…`;
}

function renderResources(panel: StatusPanel, blocks: number): string {
  return ["⚙️ RECURSOS", ...renderResourceLines(panel.resources, blocks)].join("\n");
}

function renderResourceLines(rows: PanelResourceRow[], blocks: number): string[] {
  const labelWidth = Math.max(...rows.map((row) => displayWidth(row.label)));
  const percentWidth = Math.max(
    0,
    ...rows
      .filter((row) => row.percentColumn)
      .map((row) => displayWidth(row.usage)),
  );

  return rows.map((item) => {
    const padding = " ".repeat(labelWidth - displayWidth(item.label));
    const cells: string[] = [];
    if (item.percent !== null) cells.push(progressBar(item.percent, blocks));
    if (item.usage !== "") {
      cells.push(
        displayWidth(item.usage) < percentWidth
          ? item.usage.padStart(percentWidth)
          : item.usage,
      );
    }

    const body = cells.join("  ");
    const detail =
      item.detail === ""
        ? ""
        : body === ""
          ? item.detail
          : ` · ${item.detail}`;
    const mark = item.level === "ok" ? "" : `\u00A0${levelMark(item.level)}`;

    return `${item.icon}\u00A0${item.label}${padding}  ${body}${detail}${mark}`;
  });
}

function renderServices(panel: StatusPanel, showGroups: boolean): string | null {
  const services = panel.services;
  if (services === null) return null;

  const entryOf = (unit: PanelServiceUnit): string => `${stateMark(unit.state)}\u00A0${unit.unit}`;
  const lines: string[] = [];

  if (showGroups) {
    const labelWidth = Math.max(...services.groups.map((group) => displayWidth(group.group)));
    for (const group of services.groups) {
      const entries = group.units.map(entryOf);
      const label = group.group + " ".repeat(labelWidth - displayWidth(group.group));
      const indent = " ".repeat(labelWidth + 1);
      const packed = packEntries(entries, { maxWidth: MAX_LINE_WIDTH, indent });
      const first = packed[0];
      if (first === undefined) continue;

      lines.push(`${label} ${first.slice(indent.length)}`);
      lines.push(...packed.slice(1));
    }
  } else {
    const units = services.groups.flatMap((group) => group.units);
    lines.push(...packEntries(units.map(entryOf), { maxWidth: MAX_LINE_WIDTH }));
  }

  return [`🧩 SERVICIOS ${services.running}/${services.total} activos`, ...lines].join("\n");
}

function renderWebsites(panel: StatusPanel): string | null {
  const websites = panel.websites;
  if (websites === null) return null;

  const lines = websites.items.map(
    (website) => `${website.up ? "✅" : "❌"} ${website.label} ${website.detail}`,
  );

  return [`🌐 WEBS ${websites.up}/${websites.total}`, ...lines].join("\n");
}

function renderNetwork(panel: StatusPanel): string | null {
  if (panel.network === null) return null;
  return ["📡 RED", `Bot ${formatMilliseconds(panel.network.pingMs)}`].join("\n");
}

function renderFail2ban(panel: StatusPanel): string {
  const fail2ban = panel.fail2ban;
  if (!fail2ban.available) return "🔒 FAIL2BAN · sin datos";

  return [
    `🔒 FAIL2BAN · ${fail2ban.totalBanned} IPs baneadas`,
    ...fail2ban.jails.map((jail) => `${jail.name} ${jail.banned ?? "?"}`),
  ].join("\n");
}

function renderFooter(panel: StatusPanel): string {
  return `${panel.footer.system}\n${panel.footer.updated}`;
}

export function toComponents(view: StatusView): {
  components: ContainerBuilder[];
  flags: number;
} {
  const container = new ContainerBuilder().setAccentColor(view.accentColor);
  view.blocks.forEach((block, index) => {
    if (index > 0) container.addSeparatorComponents(new SeparatorBuilder());
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(block));
  });
  if (view.image !== undefined) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${view.image.fileName}`)
          .setDescription(view.image.altText),
      ),
    );
  }

  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

export function countComponents(view: StatusView): number {
  const blocks = view.blocks.length;
  const images = view.image === undefined ? 0 : 1;
  if (blocks === 0) return 1 + images;
  return 1 + blocks + (blocks - 1) + images;
}
