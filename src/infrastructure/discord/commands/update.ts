import { SlashCommandSubcommandBuilder } from "discord.js";

import { formatClock, formatMilliseconds } from "../../../domain/services/format.ts";
import { ensureAdministrator } from "./access.ts";
import type { CommandDefinition } from "./types.ts";

export const updateCommand: CommandDefinition = {
  data: new SlashCommandSubcommandBuilder()
    .setName("update")
    .setDescription("Fuerza una actualizacion inmediata del mensaje de estado"),

  async execute(interaction, context) {
    if (!(await ensureAdministrator(interaction, context))) return;

    const result = await context.scheduler.runOnce("manual");

    if (result.error !== null) {
      await interaction.reply({
        content: `❌ La actualizacion ha fallado: ${result.error}`,
        ephemeral: true,
      });
      return;
    }

    const action = result.created ? "mensaje creado" : "mensaje editado";
    await interaction.reply({
      content: `✅ ${action} en <#${context.scheduler.channelId}> · ${formatClock(result.at)} · ${formatMilliseconds(result.durationMs)}`,
      ephemeral: true,
    });
  },
};
