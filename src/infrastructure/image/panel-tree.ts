import type { DisplayColors, ImageDisplaySettings, ImageTheme } from "../../domain/entities/inventory.ts";
import { formatMilliseconds, formatPercent } from "../../domain/services/format.ts";
import type {
  PanelResourceRow,
  PanelServiceGroup,
  StatusPanel,
} from "../../domain/services/status-panel.ts";
import type { Level } from "../../domain/services/thresholds.ts";

const MARGIN = 28;
const ROW_HEIGHT = 30;
const FONT_SANS = "Sans";
const FONT_MONO = "Mono";
const BAR_HEIGHT = 10;
const DETAIL_WIDTH = 190;

export interface PanelNode {
  type: string;
  props: {
    style?: Record<string, string | number>;
    children?: Array<PanelNode | string>;
    src?: string;
    width?: number;
    height?: number;
  };
}

export interface PanelTreeInput {
  panel: StatusPanel;
  image: ImageDisplaySettings;
  colors: DisplayColors;
  logo: string | null;
}

export interface PanelTree {
  tree: PanelNode;
  width: number;
}

export function buildPanelTree(input: PanelTreeInput): PanelTree {
  const { panel, image, colors } = input;
  const theme = image.theme;
  const width = image.width;
  const contentWidth = width - MARGIN * 2;
  const levelColor = colorForLevel(panel.level, theme, colors);

  const sections: PanelNode[] = [
    section(theme, [eyebrow("RECURSOS", theme), ...panel.resources.map((row) => resourceRow(row, theme, colors, contentWidth))]),
  ];

  if (panel.services !== null) {
    sections.push(
      section(theme, [
        eyebrow("SERVICIOS", theme, `${panel.services.running}/${panel.services.total}`),
        ...panel.services.groups.map((group) => serviceGroup(group, theme, colors)),
      ]),
    );
  }

  const columns = buildColumns(panel, theme, colors, contentWidth);
  if (columns !== null) sections.push(columns);

  sections.push(footer(panel, theme));

  const body = node({ display: "flex", flexDirection: "column", width: contentWidth, margin: MARGIN, fontFamily: FONT_SANS, color: theme.text }, [
    header(panel, image, input.logo, theme, levelColor),
    ...sections,
  ]);

  return {
    width,
    tree: node({
      display: "flex",
      width,
      background: theme.background,
      backgroundImage: `radial-gradient(circle at 90% 0%, ${rgba(theme.highlight, 0.13)}, transparent 55%)`,
    }, [body]),
  };
}

function node(style: Record<string, string | number>, children: Array<PanelNode | string> = []): PanelNode {
  return { type: "div", props: { style, children } };
}

function img(src: string, size: number, style: Record<string, string | number>): PanelNode {
  return { type: "img", props: { src, width: size, height: size, style } };
}

function colorForLevel(level: Level, theme: ImageTheme, colors: DisplayColors): string {
  switch (level) {
    case "critical":
      return colors.critical;
    case "warning":
      return colors.warning;
    case "unknown":
      return theme.muted;
    default:
      return theme.ok;
  }
}

function rgba(hex: string, alpha: number): string {
  const value = hex.slice(1);
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function header(
  panel: StatusPanel,
  image: ImageDisplaySettings,
  logo: string | null,
  theme: ImageTheme,
  levelColor: string,
): PanelNode {
  const titles: PanelNode[] = [];
  if (image.subtitle !== null) {
    titles.push(
      node({ display: "flex", fontFamily: FONT_MONO, fontSize: 12, letterSpacing: 2, color: theme.highlight }, [
        node({ color: theme.ok, marginRight: 6 }, ["$"]),
        image.subtitle.toUpperCase(),
      ]),
    );
  }
  titles.push(node({ fontSize: 26, fontWeight: 700, letterSpacing: -0.5 }, [image.title]));

  const leftChildren: Array<PanelNode | string> = [];
  if (logo !== null) leftChildren.push(img(logo, 52, { marginRight: 14 }));
  leftChildren.push(node({ display: "flex", flexDirection: "column" }, titles));

  return node({ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }, [
    node({ display: "flex", alignItems: "center" }, leftChildren),
    node({ display: "flex", alignItems: "center", fontFamily: FONT_MONO, fontSize: 13, color: levelColor }, [
      node({ width: 7, height: 7, borderRadius: 4, background: levelColor, marginRight: 8 }, []),
      panel.title,
    ]),
  ]);
}

function section(theme: ImageTheme, children: Array<PanelNode | string>): PanelNode {
  return node({ display: "flex", flexDirection: "column", padding: "18px 0", borderTop: `1px solid ${theme.line}` }, children);
}

function eyebrow(label: string, theme: ImageTheme, extra = ""): PanelNode {
  const children: Array<PanelNode | string> = [
    node({ color: theme.ok, marginRight: 8 }, ["$"]),
    label,
  ];
  if (extra !== "") {
    children.push(node({ color: theme.faint, marginLeft: 10 }, [extra]));
  }
  return node({ display: "flex", fontFamily: FONT_MONO, fontSize: 13, letterSpacing: 2, color: theme.muted, marginBottom: 10 }, children);
}

function resourceRow(
  row: PanelResourceRow,
  theme: ImageTheme,
  colors: DisplayColors,
  contentWidth: number,
): PanelNode {
  const rowColor = colorForLevel(row.level, theme, colors);
  const flagged = row.level === "warning" || row.level === "critical";
  const valueColor = flagged ? rowColor : theme.text;
  const detailColor = flagged ? rowColor : theme.muted;
  const barWidth = Math.max(80, contentWidth - 60 - 62 - DETAIL_WIDTH - 70 - 42);
  const percentText = row.percent === null ? "" : formatPercent(row.percent);
  const valueText = valueTextOf(row);

  return node({ display: "flex", alignItems: "center", height: ROW_HEIGHT, fontFamily: FONT_MONO, fontSize: 15 }, [
    node({ width: 60, flexShrink: 0, color: theme.text }, [row.label]),
    bar(row.percent, barWidth, theme),
    node({ width: 62, flexShrink: 0, marginLeft: 14, color: valueColor, justifyContent: "flex-end", display: "flex" }, [percentText]),
    node({ width: DETAIL_WIDTH, flexShrink: 0, marginLeft: 14, color: detailColor }, [valueText]),
    node({ width: 70, flexShrink: 0, color: theme.faint, justifyContent: "flex-end", display: "flex" }, [row.temperature]),
  ]);
}

function valueTextOf(row: PanelResourceRow): string {
  if (row.percentColumn) return row.detail === row.temperature ? "" : row.detail;
  return row.usage !== "" ? row.usage : row.detail;
}

function bar(percent: number | null, width: number, theme: ImageTheme): PanelNode {
  const clamped = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  const filled = clamped > 0 ? Math.max(1.5, clamped) : 0;
  const gradient = theme.barGradient
    .map((color, index) => `${color} ${Math.round((index / Math.max(1, theme.barGradient.length - 1)) * 100)}%`)
    .join(", ");

  return node({ display: "flex", width, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, background: rgba(theme.text, 0.08) }, [
    node({ width: `${filled}%`, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, backgroundImage: `linear-gradient(90deg, ${gradient})` }, []),
  ]);
}

function serviceGroup(
  group: PanelServiceGroup,
  theme: ImageTheme,
  colors: DisplayColors,
): PanelNode {
  const units = [...group.units].sort((left, right) =>
    left.unit.localeCompare(right.unit, undefined, { sensitivity: "base" }),
  );
  const running = group.units.filter((unit) => unit.level === "ok").length;

  return node({ display: "flex", flexDirection: "column", marginBottom: 4 }, [
    eyebrow(group.group.toUpperCase(), theme, `${running}/${group.units.length}`),
    node(
      { display: "flex", flexWrap: "wrap" },
      units.map((unit) => serviceChip(unit.unit, unit.level, theme, colors)),
    ),
  ]);
}

function serviceChip(unit: string, level: Level, theme: ImageTheme, colors: DisplayColors): PanelNode {
  const color = colorForLevel(level, theme, colors);
  return node(
    {
      display: "flex",
      alignItems: "center",
      fontFamily: FONT_MONO,
      fontSize: 13,
      color: theme.text,
      padding: "5px 10px",
      marginRight: 6,
      marginBottom: 6,
      borderRadius: 8,
      background: rgba(color, 0.08),
      border: `1px solid ${rgba(color, 0.25)}`,
    },
    [node({ width: 7, height: 7, borderRadius: 4, background: color, marginRight: 7 }, []), unit],
  );
}

function keyValue(key: string, value: string, theme: ImageTheme, valueColor = theme.text): PanelNode {
  return node({ display: "flex", justifyContent: "space-between", fontFamily: FONT_MONO, fontSize: 14, height: 24 }, [
    node({ color: theme.muted }, [key]),
    node({ color: valueColor }, [value]),
  ]);
}

function buildColumns(
  panel: StatusPanel,
  theme: ImageTheme,
  colors: DisplayColors,
  contentWidth: number,
): PanelNode | null {
  const left: Array<PanelNode | string> = [];
  if (panel.websites !== null) {
    left.push(eyebrow("WEBS", theme, `${panel.websites.up}/${panel.websites.total}`));
    for (const website of panel.websites.items) {
      left.push(keyValue(website.label, website.detail, theme, website.up ? theme.text : colors.warning));
    }
  }
  if (panel.network !== null) {
    if (left.length > 0) left.push(node({ height: 10 }, []));
    left.push(eyebrow("RED", theme));
    left.push(keyValue("bot", formatMilliseconds(panel.network.pingMs), theme));
  }

  const right: Array<PanelNode | string> = [];
  if (panel.fail2ban.available) {
    right.push(eyebrow("FAIL2BAN", theme, `${panel.fail2ban.totalBanned} IPs`));
    for (const jail of panel.fail2ban.jails) {
      right.push(
        keyValue(
          jail.name,
          String(jail.banned ?? "?"),
          theme,
          (jail.banned ?? 0) > 100 ? theme.highlight : theme.text,
        ),
      );
    }
  } else {
    right.push(eyebrow("FAIL2BAN", theme));
    right.push(node({ display: "flex", fontFamily: FONT_MONO, fontSize: 14, color: theme.faint }, ["sin datos"]));
  }

  if (left.length === 0 && right.length === 0) return null;

  if (left.length === 0) {
    return section(theme, right);
  }

  const leftWidth = Math.floor(contentWidth * 0.48);
  return section(theme, [
    node({ display: "flex" }, [
      node({ display: "flex", flexDirection: "column", width: leftWidth, marginRight: 32 }, left),
      node({ display: "flex", flexDirection: "column", flexGrow: 1 }, right),
    ]),
  ]);
}

function footer(panel: StatusPanel, theme: ImageTheme): PanelNode {
  return node(
    {
      display: "flex",
      flexDirection: "column",
      marginTop: 18,
      paddingTop: 14,
      borderTop: `1px solid ${theme.line}`,
      fontFamily: FONT_MONO,
      fontSize: 12,
      color: theme.faint,
    },
    [node({ display: "flex" }, [panel.footer.system]), node({ display: "flex", marginTop: 4 }, [panel.footer.updated])],
  );
}
