import { SlashCommandSubcommandBuilder } from "discord.js";

import {
  formatAgo,
  formatClock,
  formatInterval,
  formatMilliseconds,
  formatUptime,
} from "../../../domain/services/format.ts";
import { ensureAdministrator } from "./access.ts";
import type { CommandDefinition } from "./types.ts";

export const botStatusCommand: CommandDefinition = {
  data: new SlashCommandSubcommandBuilder()
    .setName("bot")
    .setDescription("Estado del bot: bucle, latencia y ultima publicacion"),

  async execute(interaction, context) {
    if (!(await ensureAdministrator(interaction, context))) return;

    const now = Date.now();
    const last = context.scheduler.lastRun;
    const lines = [`🤖 ${context.config.botDisplayName} v${context.version}`];

    lines.push(
      `Bucle: cada ${formatInterval(context.config.updateIntervalSeconds)} · canal <#${context.scheduler.channelId}>`,
    );

    if (last === null) {
      lines.push("Última publicación: todavía ninguna");
    } else {
      const action = last.created ? "mensaje creado" : "mensaje editado";
      lines.push(
        `Última publicación: ${formatClock(last.at)} (${formatAgo((now - last.at.getTime()) / 1000)}) · ${action} · ${formatMilliseconds(last.durationMs)}`,
      );
      if (last.error !== null) lines.push(`⚠️ Último ciclo con error: ${last.error}`);
    }

    lines.push(`Latencia del gateway: ${formatMilliseconds(context.gatewayPingMs())}`);
    lines.push(
      `En marcha desde: ${formatClock(context.startedAt)} (${formatUptime((now - context.startedAt.getTime()) / 1000)})`,
    );

    await interaction.reply({ content: lines.join("\n"), ephemeral: true });
  },
};
