<div align="center">

# server-status

**Bot de Discord que publica el estado de un servidor: métricas, temperaturas,
servicios systemd, webs y latencias, en un solo mensaje que se edita.**

</div>

[English](README.md)

---

## Qué hace

- Publica **un único mensaje** por canal y lo **edita** en cada ciclo (no borra ni
  reenvía, así no se pierden reacciones ni hilos).
- Recoge CPU, GPU, RAM, el uso de **cada volumen montado** y uptime: CPU y RAM
  con `systeminformation`, el uso de la GPU de `/sys/class/drm`.
- Lee **temperaturas reales** de CPU, GPU, NVMe y discos SATA: por
  `/sys/class/hwmon` (sin privilegios) y `smartctl` para los SATA. Cada lectura
  viaja en la fila del recurso al que va enlazada.
- Comprueba las **unidades systemd** (las del sistema y las del usuario del bot) y,
  por HTTP, las **webs** que le digas.
- Muestra el estado y la latencia del propio bot, y el resumen de fail2ban.
- Avisa de **umbrales** (CPU, memoria, disco, ping y temperatura) con cooldown:
  al log del servicio, o a un canal de Discord si defines `ALERT_CHANNEL_ID`.
- Incluye `/server-status unban` para desbanear una IP de todas las cárceles de fail2ban.
- Dos formatos de mensaje, a elegir con `STATUS_LAYOUT` en el `.env`: `text` (por defecto,
  Components V2 de Discord) o `image`, un PNG del panel entero generado con
  [satori](https://github.com/vercel/satori) y resvg (WebAssembly) dentro del mismo mensaje
  editado. La imagen se ve igual en cualquier ancho de pantalla; su título, logo, fuentes y
  colores se configuran en `display.image` del inventario.

Todo lo que muestra sale de la configuración: no hay hosts, servicios ni canales
en el código.

## Requisitos

- Node 22 o superior
- Linux con systemd
- Opcional: `lm-sensors` y `smartmontools` para las temperaturas, y `fail2ban`
  para el comando de desbaneo (que usa un helper NOPASSWD para desbanear; ver
  `FAIL2BAN_UNBAN_HELPER` en `.env.example`)

## Instalación

Este repositorio **no incluye** ninguna aplicación de Discord: cada uno usa la
suya. Para montarlo:

1. **Crea la aplicación y el bot** en el
   [portal de desarrolladores](https://discord.com/developers/applications):
   *New Application* → pestaña **Bot** → *Reset Token* → copia el token.
2. **Invita el bot** a tu servidor con los permisos `Send Messages` y
   `Embed Links` (y `Manage Messages` si quieres que limpie mensajes viejos).
3. **Clona e instala**:

   ```bash
   git clone <tu-repo> server-status
   cd server-status
   pnpm install
   ```

4. **Configura**:

   ```bash
   cp .env.example .env && chmod 600 .env
   cp inventory.yaml.example inventory.yaml
   ```

   En `.env` rellena `DISCORD_TOKEN` y `STATUS_CHANNEL_IDS` (uno o varios canales
   separados por comas, para publicar el mismo estado en varios servidores). En
   `inventory.yaml` pon tus webs, tus unidades systemd y tus sensores.

   El `.env` lleva el token y no se versiona; `inventory.yaml` describe tu
   máquina y tampoco.

5. **Arranca**:

   ```bash
   pnpm dev      # desarrollo, con recarga
   pnpm build    # bundle de produccion en dist/
   pnpm start
   ```

## Comandos

| Comando | Qué hace | Permisos |
|---|---|---|
| `/server-status status` | Estado completo, como respuesta efímera | rol configurado o acceso abierto si la lista está vacía |
| `/server-status update` | Fuerza una actualización inmediata | permiso Administrador de Discord |
| `/server-status channel [canal]` | Fija el canal de publicación y publica ya | permiso Administrador de Discord |
| `/server-status bot` | Estado del bot: ciclo, latencia y última publicación | permiso Administrador de Discord |
| `/server-status unban <ip>` | Desbanea la IP de todas las cárceles de fail2ban | rol configurado o permiso Administrador de Discord si la lista está vacía |

`/server-status channel` deja ese canal como el único destino. Para publicar en varios a la
vez, la lista va en `STATUS_CHANNEL_IDS`.

## Configuración

- **`.env`** — token, canales, roles, intervalo, timeouts y rutas. Está
  documentado entero en `.env.example`.
- **`inventory.yaml`** — qué se monitoriza: webs, servicios agrupados, sensores
  con sus umbrales, las filas de recursos del mensaje (CPU, GPU, RAM y
  volúmenes), qué bloques se muestran y los umbrales de alerta. Está comentado
  en `inventory.yaml.example`.

En cada grupo de servicios, `units` son las unidades del sistema y `user_units`, las
que gestiona `systemctl --user` en la cuenta con la que corre el bot.

Con `STATUS_LAYOUT=image`, `display.image` es obligatorio: `title`, `subtitle` y
`logo` (SVG o PNG) opcionales, las fuentes en `fonts` (`sans`, `sans_bold` y
`mono`, TTF u OTF: satori no lee woff2), y `theme` y `width` opcionales. Si una
imagen falla al generarse, ese ciclo se publica en texto.

Un `.env` o un `inventory.yaml` mal puestos **abortan el arranque** diciendo qué
clave falla, en vez de arrancar a medias.

## Arquitectura

Hexagonal (puertos y adaptadores):

```
src/
├── domain/           entidades, puertos y lógica pura (sin sistema ni Discord)
├── application/      casos de uso: recolectar, publicar, evaluar alertas
├── infrastructure/   adaptadores: systeminformation, hwmon, smartctl, systemd,
│                     HTTP, fail2ban, Discord y persistencia
└── index.ts          composition root: cablea puertos con adaptadores
```

`domain/` no importa nada de `infrastructure/`, y `application/` solo depende de
`domain/`. Eso es lo que permite testear los ciclos con dobles en vez de tocar el
sistema.

## Desarrollo

```bash
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest
pnpm lint        # eslint
pnpm build       # esbuild -> dist/index.js
```

## Despliegue

El repositorio trae las plantillas de `deploy/` (unidad de systemd, tmpfiles y
logrotate) y un `Makefile`:

```bash
make check      # typecheck, tests y lint
make install    # renderiza las plantillas e instala la unidad (una vez, con sudo)
make deploy     # build + rsync a <DEST> + restart
make logs       # journalctl del servicio
```

`make install` sustituye los marcadores de las plantillas (`@DEPLOY_USER@`,
`@DEPLOY_GROUP@`, `@DEPLOY_HOME@`, `@DEST@` y `@NODE_BIN@`) por los valores de
tu máquina: el usuario que invoca `make`, su grupo y su home, su binario de Node
y el destino de `DEST`. Para otro destino: `make install DEST=/ruta/del/servicio`
(y el mismo `DEST` en `make deploy`).

El bundle de esbuild es autocontenido: `dist/index.js` no necesita
`node_modules` en destino; `pnpm build` copia a su lado el `index_bg.wasm` de
resvg y `make deploy` sincroniza los dos. La plantilla de la unidad arranca el bot con un
lanzador de secretos de tu máquina; si no usas uno, cambia `ExecStart` por la
invocación directa de Node.

## Licencia

MIT
