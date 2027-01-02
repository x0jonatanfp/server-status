import type { CommandContext, CommandInteraction } from "./types.ts";

export function hasRequiredRole(roleNames: string[], requiredRoles: string[]): boolean {
  if (requiredRoles.length === 0) return true;
  return roleNames.some((role) => requiredRoles.includes(role));
}

export function deniedMessage(requiredRoles: string[]): string {
  return `❌ No tienes permiso para usar este comando. Roles admitidos: ${requiredRoles.join(", ")}`;
}

export async function ensureAdministrator(
  interaction: CommandInteraction,
  context: CommandContext,
): Promise<boolean> {
  if (interaction.isAdministrator()) return true;

  context.logger.warn("comando denegado: falta el permiso Administrador");
  await interaction.reply({
    content: "❌ No tienes permiso para usar este comando. Necesitas el permiso Administrador de Discord.",
    ephemeral: true,
  });
  return false;
}

export async function ensureRole(
  interaction: CommandInteraction,
  context: CommandContext,
): Promise<boolean> {
  const requiredRoles = context.config.requiredRoles;
  if (hasRequiredRole(interaction.roleNames(), requiredRoles)) return true;

  context.logger.warn(`comando denegado: faltan roles (${requiredRoles.join(", ")})`);
  await interaction.reply({ content: deniedMessage(requiredRoles), ephemeral: true });
  return false;
}
