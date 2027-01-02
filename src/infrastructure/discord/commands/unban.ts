import { SlashCommandSubcommandBuilder } from "discord.js";

import { InvalidIpError } from "../../fail2ban/client.ts";
import type { Fail2banUnbanResult } from "../../../domain/entities/fail2ban-status.ts";
import { ensureAdministrator, ensureRole } from "./access.ts";
import type { CommandDefinition } from "./types.ts";

export const UNBAN_RESULT_TTL_MS = 8000;

export const unbanCommand: CommandDefinition = {
  data: new SlashCommandSubcommandBuilder()
    .setName("unban")
    .setDescription("Desbanea una IP de todas las carceles de fail2ban")
    .addStringOption((option) =>
      option.setName("ip").setDescription("IP a desbanear").setRequired(true),
    ),

  async execute(interaction, context) {
    const ensureAccess = context.config.requiredRoles.length > 0 ? ensureRole : ensureAdministrator;
    if (!(await ensureAccess(interaction, context))) return;

    const ip = interaction.getString("ip")?.trim() ?? "";
    if (ip === "") {
      await interaction.reply({ content: "❌ Indica la IP a desbanear.", ephemeral: true });
      return;
    }

    try {
      const result = await context.unban(ip);
      await interaction.reply({
        content: summarize(result),
        ephemeral: true,
        deleteAfterMs: UNBAN_RESULT_TTL_MS,
      });
    } catch (error) {
      if (error instanceof InvalidIpError) {
        await interaction.reply({ content: `❌ ${error.message}`, ephemeral: true });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      context.logger.error(`desbaneo de ${ip} falló: ${message}`);
      await interaction.reply({
        content: `❌ No se pudo desbanear ${ip}: ${message}`,
        ephemeral: true,
      });
    }
  },
};

function summarize(result: Fail2banUnbanResult): string {
  const total = result.jails.length;
  const unbanned = result.jails.filter((jail) => jail.ok).length;
  if (total === 0) return "⚠️ fail2ban no tiene cárceles configuradas.";

  const line =
    unbanned === total
      ? `✅ ${result.ip} desbaneada en las ${total} cárceles.`
      : unbanned === 0
        ? `❌ No se pudo desbanear ${result.ip} en ninguna de las ${total} cárceles.`
        : `⚠️ ${result.ip} desbaneada en ${unbanned}/${total} cárceles.`;

  const failed = result.jails.filter((jail) => !jail.ok).map((jail) => jail.name);
  return failed.length === 0 ? line : `${line} Fallan: ${failed.join(", ")}.`;
}
