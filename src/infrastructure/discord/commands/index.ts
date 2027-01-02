import { SlashCommandBuilder } from "discord.js";

import type { CommandDefinition } from "./types.ts";
import { botStatusCommand } from "./botStatus.ts";
import { setChannelCommand } from "./setChannel.ts";
import { statusCommand } from "./status.ts";
import { unbanCommand } from "./unban.ts";
import { updateCommand } from "./update.ts";

export const ROOT_COMMAND = "server-status";

const subcommands: readonly CommandDefinition[] = [
  statusCommand,
  updateCommand,
  setChannelCommand,
  botStatusCommand,
  unbanCommand,
];

export function findSubcommand(name: string): CommandDefinition | undefined {
  return subcommands.find((subcommand) => subcommand.data.name === name);
}

export function rootPayload(): ReturnType<SlashCommandBuilder["toJSON"]> {
  const root = new SlashCommandBuilder()
    .setName(ROOT_COMMAND)
    .setDescription("Estado de la maquina y control del bot");
  for (const subcommand of subcommands) root.addSubcommand(subcommand.data);
  return root.toJSON();
}

export type { CommandContext, CommandDefinition, CommandInteraction, CommandReply } from "./types.ts";
