import { pathToFileURL } from "node:url";

import { collectStatus } from "./application/collect-status.ts";
import { AlertChecker } from "./application/check-alerts.ts";
import { StatusLoop } from "./application/publish-status.ts";
import type { CommandContext } from "./infrastructure/discord/commands/index.ts";
import {
  attachPresence,
  buildActivity,
  connect,
  createBotStatusPort,
  createDiscordClient,
  createShutdown,
  handleInteraction,
  registerCommands,
} from "./infrastructure/discord/client.ts";
import {
  createChannelResolver,
  createDiscordAlertNotifier,
  createDiscordPublisher,
} from "./infrastructure/discord/publisher.ts";
import { createStatusRenderer } from "./infrastructure/discord/status-view.ts";
import { createPanelImageRenderer } from "./infrastructure/image/status-image.ts";
import type { StatusPanelOptions } from "./domain/services/status-panel.ts";
import { createFail2banClient } from "./infrastructure/fail2ban/client.ts";
import { createWebsiteProbePort } from "./infrastructure/http/website-probe.ts";
import { createSystemMetricsPort } from "./infrastructure/metrics/system-information.ts";
import { createTemperaturePort } from "./infrastructure/metrics/temperatures.ts";
import { createLogger } from "./infrastructure/logging/logger.ts";
import { JsonStateStore } from "./infrastructure/persistence/state-store.ts";
import { createServiceStatusPort } from "./infrastructure/systemd/service-status.ts";
import { loadAppConfig } from "./infrastructure/config/env.ts";
import { loadInventory } from "./infrastructure/config/inventory.ts";
import { ConfigError } from "./infrastructure/config/validation.ts";
import { VERSION } from "./infrastructure/config/version.ts";

export async function main(): Promise<void> {
  let app;
  let inventory;
  try {
    app = loadAppConfig();
    inventory = loadInventory(app.inventoryPath, { image: app.statusLayout === "image" });
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`configuracion invalida: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger({ logFile: app.logFile, level: app.logLevel });
  logger.info(`arrancando ${app.botDisplayName} v${VERSION}`);


  const store = new JsonStateStore({ path: app.statePath, logger });
  const client = createDiscordClient();
  const resolver = createChannelResolver(client);

  const refreshPresence = attachPresence(client, buildActivity(app.activity), logger);

  const metrics = createSystemMetricsPort({
    mounts: inventory.resources.disks.map((disk) => disk.mount),
    gpuBusyPercentPath: inventory.resources.gpu.busyPercentPath,
  });
  const temperatures = createTemperaturePort({ sensors: inventory.temperatures });
  const services = createServiceStatusPort({ groups: inventory.services });
  const websites = createWebsiteProbePort({
    websites: inventory.websites,
    timeoutMs: app.httpTimeoutMs,
  });
  const fail2ban = createFail2banClient({
    sudoPath: app.sudoPath,
    clientPath: app.fail2banClientPath,
    helperPath: app.fail2banUnbanHelperPath,
  });
  const botStatus = createBotStatusPort(client);

  const panelOptions: StatusPanelOptions = {
    display: inventory.display,
    resources: inventory.resources,
    thresholds: inventory.alerts.thresholds,
    updateIntervalSeconds: app.updateIntervalSeconds,
    version: VERSION,
  };
  const renderer = createStatusRenderer(panelOptions);
  const imageRenderer =
    app.statusLayout === "image" && inventory.display.image !== null
      ? createPanelImageRenderer({
          panel: panelOptions,
          image: inventory.display.image,
          colors: inventory.display.colors,
        })
      : null;
  const publisher = createDiscordPublisher(resolver, logger);


  const overrideChannelId = await store.getStatusChannelId();
  const channelIds =
    overrideChannelId !== null ? [overrideChannelId] : app.statusChannelIds;

  const collect = () =>
    collectStatus({ metrics, temperatures, services, websites, fail2ban, botStatus });

  const alertChecker = new AlertChecker({ settings: inventory.alerts });

  const scheduler = new StatusLoop({
    updateIntervalSeconds: app.updateIntervalSeconds,
    channelIds,
    collect,
    renderer,
    imageRenderer,
    publisher,
    store,
    logger,
    alertChecker,
    notifier: createDiscordAlertNotifier({
      resolver,
      alertChannelId: app.alertChannelId,
      logger,
    }),
    onRun: () => refreshPresence(),
  });

  const context: CommandContext = {
    config: app,
    inventory,
    scheduler,
    store,
    collect,
    render: (snapshot) => renderer.render(snapshot),
    unban: (ip) => fail2ban.unban(ip),
    gatewayPingMs: () => (client.isReady() ? Math.max(0, client.ws.ping) : null),
    version: VERSION,
    startedAt: new Date(),
    logger,
  };

  client.on("interactionCreate", (interaction) => {
    void handleInteraction(interaction, context, logger);
  });

  const shutdown = createShutdown({
    stopLoop: () => scheduler.stop(),
    destroyClient: () => {
      client.destroy();
    },
    logger,
    exit: (code) => process.exit(code),
  });
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  await connect({
    client,
    config: app,
    logger,
    exit: (code) => process.exit(code),
    onReady: async (ready) => {
      await registerCommands(ready, app.guildId, logger);
      scheduler.start();
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
