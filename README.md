# Twinmotion MCP Console

Client web léger (HTML/CSS/JavaScript vanilla, zéro dépendance) pour piloter **Twinmotion 2027.1** via son serveur MCP local (`http://localhost:8100/mcp`, JSON-RPC 2.0 sur Streamable HTTP).

- **Chat IA** : instructions en langage naturel → Claude (Anthropic), OpenAI ou une API compatible OpenAI (Ollama, LM Studio…) choisit et exécute les outils MCP de Twinmotion.
- **Pièces jointes** : images (réduites automatiquement), PDF et fichiers texte (CSV, JSON, MD, IFC…) via le trombone, le glisser-déposer ou Ctrl+V.
- **Mode manuel** : formulaires générés depuis `tools/list`, commandes rapides en 1 clic, outils épinglables.
- **Console JSON-RPC** : requêtes et réponses brutes en temps réel (filtre, export JSON).
- **Aide CORS** : diagnostic automatique, `index.html` autonome téléchargeable, mini-proxy PowerShell prêt à copier.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Structure de l'interface |
| `style.css` | Thème sombre CAO/BIM |
| `app.js` | Client MCP, chat IA, mode manuel, logs, aide CORS |

## Utilisation

1. Lancez Twinmotion 2027.1 avec son serveur MCP activé.
2. Ouvrez l'application (GitHub Pages ou `index.html` en local).
3. Cliquez sur **Tester la connexion**.
4. Pour le chat, saisissez une clé API dans le panneau « Assistant IA » (stockée uniquement dans le `localStorage` du navigateur).

Si la connexion est bloquée (CORS), cliquez sur **Aide connexion** : lancez le proxy PowerShell fourni puis **Utiliser le proxy** (`http://localhost:8101/mcp`).

## Publication sur GitHub Pages

1. Poussez `index.html`, `style.css`, `app.js` (et ce README) à la racine de la branche `main`.
2. Sur GitHub : **Settings → Pages**.
3. **Source : Deploy from a branch**, branche `main`, dossier `/ (root)`, puis **Save**.
4. Après 1 à 2 minutes, le site est en ligne sur `https://<utilisateur>.github.io/<depot>/`.
