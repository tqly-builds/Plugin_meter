# Plugin Meter

A public comparison of four Claude Code skill packs, rated by an AI model every two weeks:
https://pluginmeter.lyforge.net/

| Pack | Source |
|---|---|
| gstack | [garrytan/gstack](https://github.com/garrytan/gstack) |
| pstack | [cursor/plugins](https://github.com/cursor/plugins/tree/main/pstack) (`pstack/` folder) |
| Matt Pocock | [mattpocock/skills](https://github.com/mattpocock/skills) |
| Addy Osmani | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) |

The website shows, per use case, which pack is strongest (0–5 stars, relative to the others), which skills the rating is based on, each pack's signature skills and "only here" skills, install commands, and how recently each pack changed.

Ratings are **AI judgment from skill names and descriptions only**. They are unofficial, can be wrong, and are not endorsed by the pack authors.

## How it works

| Job | When | Needs AI? | What it does |
|---|---|---|---|
| `freshness.yml` | daily | no | Reads stars, releases and "last changed" dates from the GitHub API into `site/data/freshness.json`. pstack's date counts only commits touching `pstack/`. |
| `ratings.yml` | 1st and 15th of each month, or the manual button | yes | Clones the four repos, reads every skill's name and description, asks the OpenRouter model to rate every use case (twice), validates the answers, writes `site/data/ratings/latest.json` plus a dated copy in `site/data/ratings/history/`. |
| Cloudflare Pages | on every commit | no | Serves the `site/` folder as is. No build step. |

Rating rules, enforced in code (`scripts/rating-core.mjs`, covered by `npm test`):
- Stars are relative to the other packs for that use case; cited evidence skills must really exist in that pack, or the answer is rejected and retried once.
- Two runs per use case; if they differ by 2+ stars the cell is shown as "unsure".
- The model never sees stars, popularity or author fame.
- Skill text comes from third-party repos, so it is passed as untrusted data and the output is strictly validated. The model has no tools and no secrets.
- Nothing is written unless every call succeeded. On failure the old ratings stay online, the site shows a stale banner after 35 days, and the workflow opens an issue.
- A cost cap (`MAX_COST_USD`, default 5) stops the run if OpenRouter's reported cost passes it.
- The model may suggest missing use cases; they arrive as a GitHub issue and never change the table by themselves.

## One-time setup

1. **GitHub → Settings → Secrets and variables → Actions**
   - Secret `OPENROUTER_API_KEY`: your OpenRouter key.
   - Variable `OPENROUTER_MODEL`: an OpenRouter model id (see openrouter.ai/models). A strong model is recommended; ratings quality depends on it.
   - Variable `MAX_COST_USD` (optional): per-run cap, default 5.
2. **GitHub → Actions**: run **Freshness** once, then **AI ratings** once, using "Run workflow".
3. **Cloudflare → Workers & Pages → Create → Pages → Connect to Git**, pick this repo:
   - Build command: none (leave empty)
   - Build output directory: `site`
   - Then **Custom domains** → add your subdomain (the domain must use Cloudflare DNS).

Workflows are triggered only by the schedule or the manual button, never by pull requests, so a fork cannot cause a run that uses your key.

## Change what is compared

- Packs: edit `config/packs.json` (repo, skill folder filter, namespace, install commands).
- Use cases: edit `config/use-cases.json`. Keep ids stable so history stays comparable.
- Run `node scripts/fetch-skills.mjs` (or wait for the next rating run) after changing either file.

## Local development

```bash
npm test                 # unit tests, no network
node scripts/fetch-skills.mjs
node scripts/serve.mjs   # preview site/ at http://localhost:8787
```

Requires Node 20+. No dependencies to install.

## Notes

- **gstack names:** its Claude Code plugin is only an installer; skills are installed to `~/.claude/skills/gstack`, so they appear unprefixed (`/review`), while the other three appear as `plugin:skill`.
- **"Most used" skills:** nobody publishes per-skill usage, so the site shows "signature skills" instead: the skills cited most in the use cases where a pack rates best.
