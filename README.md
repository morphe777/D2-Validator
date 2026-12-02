# d2-validator-mcp

Serveur MCP réseau, sans état, qui valide (et rend) du code [D2](https://d2lang.com)
avec **exactement le même moteur** que le plugin Obsidian
[D2 Standalone](https://github.com/m-haruki/obsidian-d2-standalone) :
`@terrastruct/d2` **0.1.33** (WASM, compilateur D2 `v0.7.0-HEAD`).

Les agents IA (Claude et autres) qui modifient des blocs ` ```d2 ` dans les
notes appellent `d2_validate` avant d'écrire : ce que le service déclare valide se
compile de la même façon dans Obsidian.

Fork privé de [ItsJooL/d2-mcp](https://github.com/ItsJooL/d2-mcp) (MIT) : le code n'est pas publié ;
l'image Docker est **publique** sur Docker Hub (`morphe777/d2-validator-mcp`, dépôt dédié, distinct de Mémento) et déployée sur l'infra Docker.

## Outils MCP

| Outil | Rôle |
|---|---|
| `d2_validate` | Compile le code et renvoie les erreurs avec ligne/colonne. |
| `d2_render` | Compile et rend en SVG (ou ASCII). |
| `d2_inspect` | Résumé texte de la structure (formes, connexions, boards), sans rendu. |
| `d2_engine_version` | Version de `@terrastruct/d2` et du compilateur D2 utilisés. |
| `d2_list_themes` | Thèmes disponibles (ID + nom). |
| `d2_list_layouts` | Moteurs de layout disponibles (dagre, elk). |

Réponse de `d2_validate` (aussi dans `structuredContent`) :

```json
{ "valid": true }
```

```json
{
  "valid": false,
  "error": "<message brut du moteur>",
  "errors": [
    { "line": 1, "column": 1, "message": "connection missing destination" },
    { "line": 1, "column": 6, "message": "maps must be terminated with }" }
  ]
}
```

`line`/`column` commencent à 1. Ils valent `null` quand le moteur ne donne pas de
position (timeout, entrée trop grande, message non structuré) ; `errors` contient
alors une seule entrée avec le message brut.

## Endpoints HTTP

| Méthode / chemin | Rôle |
|---|---|
| `POST /mcp` | MCP en Streamable HTTP, mode sans état (pas de session). Jeton requis si `MCP_TOKEN` est défini. |
| `GET /mcp`, `DELETE /mcp` | `405` : pas de flux serveur ni de session en mode sans état. |
| `GET /health` | `200 {"status":"ok"}` quand le moteur D2 est chargé, `503` sinon. Jamais authentifié (healthcheck Docker). |

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port d'écoute HTTP. |
| `HOST` | `0.0.0.0` | Interface d'écoute. |
| `MCP_TOKEN` | *(vide)* | Si défini, `/mcp` exige `Authorization: Bearer <MCP_TOKEN>`. Vide = authentification désactivée. |
| `MAX_INPUT_KB` | `256` | Taille max du code D2 (en Ko, octets UTF-8) acceptée par **tous** les outils. Le corps HTTP est limité en conséquence. |
| `COMPILE_TIMEOUT_MS` | `10000` | Durée max d'**un** appel au moteur (compilation, rendu). Au-delà, l'appel échoue et le worker est tué puis recréé. |

Compose uniquement : `D2V_BIND_IP` (adresse de l'hôte sur laquelle publier le port,
défaut `127.0.0.1` : la machine seule ; mettre l'IP LAN pour les agents du réseau) et
`D2V_PORT` (port publié, défaut 3000).

## Sécurité et fonctionnement

- **Sans état** : un serveur MCP neuf par requête ; seul le moteur D2 est partagé.
- **Moteur sérialisé** : le wrapper `@terrastruct/d2` 0.1.33 n'utilise qu'un worker et ne
  mémorise que la promesse du dernier appel ; deux appels simultanés se mélangent
  (les premiers ne se résolvent jamais, le dernier reçoit le résultat d'un autre).
  `src/engine.ts` met donc les appels en file (FIFO, un à la fois). Les requêtes
  concurrentes sont correctes mais traitées l'une après l'autre.
- **Timeout réel** : à l'expiration, le worker est terminé et un nouveau est démarré ;
  une compilation bloquée (ELK typiquement) ne bloque pas les suivantes.
- **Aucun binaire externe**, aucun `child_process`, aucune écriture disque, aucune requête
  sortante dans le code du serveur. Dans l'image, Node tourne avec son modèle de
  permissions (`--permission --allow-fs-read=/app --allow-worker`) : lecture seule de
  `/app`, pas d'écriture, pas de processus enfant. Le message `SecurityWarning ... --allow-worker`
  au démarrage est attendu (le moteur WASM tourne dans un worker thread).
- Les icônes (`icon: https://...`) ne sont **pas** téléchargées par le serveur : seule
  l'URL est inscrite dans le SVG.
- Le jeton est comparé en temps constant. Pas de TLS intégré : exposer le service
  derrière le reverse proxy du homelab si on sort du LAN.

## Limitations du moteur (v0.7.0-HEAD, comme le plugin)

- **`@import` / `...@fichier`** : non supportés. Le moteur ne voit que le code fourni
  (pas de système de fichiers) ; c'est aussi le cas d'un bloc ` ```d2 ` dans Obsidian.
- **TALA** : absent (propriétaire, pas dans le build WASM). Seuls `dagre` (défaut) et `elk`.
- **ELK** : très lent en WASM ; un gros diagramme ELK dépasse vite `COMPILE_TIMEOUT_MS`.
- Toute syntaxe introduite après D2 0.7.0 est refusée, ce qui est voulu : elle ne
  s'afficherait pas non plus dans Obsidian.

## Configuration des clients MCP

**Claude Code** (CLI) :

```bash
claude mcp add --transport http d2-validator http://<hôte>:3000/mcp \
  --header "Authorization: Bearer <MCP_TOKEN>"
```

**Fichier `.mcp.json`** (Claude Code, projet) — le jeton vient de l'environnement :

```json
{
  "mcpServers": {
    "d2-validator": {
      "type": "http",
      "url": "http://<hôte>:3000/mcp",
      "headers": { "Authorization": "Bearer ${D2_MCP_TOKEN}" }
    }
  }
}
```

**Autres clients** : déclarer un serveur MCP de type *Streamable HTTP*
(parfois appelé `http` ou `streamable-http`) sur `http://<hôte>:3000/mcp`, avec l'en-tête
`Authorization: Bearer <MCP_TOKEN>`. Pas de session à gérer.

**Test à la main** avec `curl` :

```bash
curl -s http://<hôte>:3000/mcp \
  -H 'Authorization: Bearer <MCP_TOKEN>' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"d2_validate","arguments":{"d2_code":"a -> {"}}}'
```

## Développement

Prérequis : Node.js 22+ (l’image utilise Node 24).

```bash
npm ci
npm test                      # build + suite node:test (moteur, erreurs, inspect, HTTP de bout en bout)
npm run build && npm start    # serveur sur http://localhost:3000/mcp
npm run check-plugin-version  # compare la version D2 avec celle du plugin Obsidian
```

`check-plugin-version` lit le `package-lock.json` du plugin sur GitHub à sa **dernière
release** (ou à `PLUGIN_REF=<tag|branche|commit>`) et sort en `1` si sa version de
`@terrastruct/d2` diffère de la nôtre (`2` si la vérification est impossible).
`GITHUB_TOKEN` est optionnel (quota de l'API GitHub). C'est un outil de développement :
le serveur, lui, ne fait aucune requête sortante.

## Image Docker (build et push)

Même procédure que Mémento : `install/build-and-push.sh`, lancé depuis cette machine
(Docker connecté au compte Docker Hub `morphe777`). Le script refuse de construire si des
modifications ne sont pas commitées, ou si le commit courant n'a pas le tag `v<version>`
(version lue dans `package.json`).

```bash
npm test && npm run check-plugin-version   # contrôles locaux
git tag v1.0.0                              # tag = version de package.json
install/build-and-push.sh --no-push         # build seul, pour vérifier
install/build-and-push.sh                   # build + push morphe777/d2-validator-mcp:1.0.0 et :latest
```

L'image porte les labels OCI (`version`, `created`) et
`io.d2-validator-mcp.d2-engine-version` (version de `@terrastruct/d2` embarquée).

Test rapide de l'image en local :

```bash
docker run -d -p 127.0.0.1:3000:3000 -e MCP_TOKEN=change-me morphe777/d2-validator-mcp:1.0.0
curl -s localhost:3000/health
```

Multi-arch amd64 + arm64, si l'infra Docker passe sur arm64 (nécessite buildx et QEMU ;
non testé) :

```bash
docker buildx create --use --name multi        # une seule fois
docker buildx build --platform linux/amd64,linux/arm64 \
  --build-arg VERSION=1.0.0 -t morphe777/d2-validator-mcp:1.0.0 --push .
```

## Déploiement (Portainer, mode Repository)

1. Copier `docker-compose.yml` dans le repo `stacks` (par exemple `d2-validator-mcp/docker-compose.yml`).
2. Portainer → *Stacks* → *Add stack* → *Repository* : URL du repo `stacks`, chemin du compose.
3. *Environment variables* : `MCP_TOKEN` (obligatoire en pratique), `D2V_BIND_IP` (IP LAN
   du serveur Docker pour que les agents l'atteignent), et si besoin `D2V_PORT`,
   `MAX_INPUT_KB`, `COMPILE_TIMEOUT_MS`.
4. Déployer, puis vérifier que le conteneur passe `healthy`.

Le compose fige la version de l'image (jamais `latest`) et utilise un système de fichiers
en lecture seule, `cap_drop: ALL` et des limites mémoire/PID. Pas de
`no-new-privileges` : avec Docker installé via snap (cas de l'hôte de déploiement), cette
option empêche le conteneur de démarrer (`exec /usr/local/bin/docker-entrypoint.sh:
operation not permitted`).

## Mise à jour quand le plugin change de version D2

Symptôme : `npm run check-plugin-version` échoue (exit 1) après une nouvelle release du plugin.

1. Lire la version du plugin : `npm run check-plugin-version` l'affiche (ligne `plugin`).
2. Figer la nouvelle version exacte (sans `^` ni `~`, `.npmrc` impose `save-exact`) :
   ```bash
   npm install @terrastruct/d2@<nouvelle-version>
   grep -n '"@terrastruct/d2"' package.json package-lock.json   # vérifier : version exacte
   ```
3. Relire `node_modules/@terrastruct/d2/dist/node-esm/index.js` : si le wrapper gère
   désormais les appels concurrents ou expose une annulation, `src/engine.ts` reste
   valable mais peut être simplifié. Vérifier aussi que `worker`, `ready`, `version()` et
   `jsVersion()` existent toujours (utilisés par `src/engine.ts`).
4. Adapter les tests si besoin (`test/engine.test.mjs` vérifie `0.1.33` et `v0.7.*`), puis :
   ```bash
   npm test
   npm run check-plugin-version
   ```
5. Augmenter la version du fork (`npm version minor --no-git-tag-version`), commit,
   `git tag v<version>`, puis `install/build-and-push.sh`.
6. Dans le repo `stacks`, changer la version de l'image dans `docker-compose.yml`
   (`morphe777/d2-validator-mcp:<version>`), commit, puis redéployer la stack dans Portainer.
7. Vérifier : `d2_engine_version` renvoie la nouvelle version de `@terrastruct/d2`.

## Skill D2

`skills/d2/SKILL.md` (hérité du projet d'origine) apprend aux agents à écrire du D2.
Il est adapté à ce service : workflow Obsidian (le code va dans le bloc ` ```d2 ` de la
note, validé par `d2_validate` avant écriture), pas d'`@import`, et tous ses exemples
compilent avec le moteur v0.7.0-HEAD.

## Licence

MIT : voir [LICENSE](LICENSE) (copyright d'origine d'ItsJooL conservé). Le moteur
`@terrastruct/d2` est distribué sous licence MPL-2.0.
