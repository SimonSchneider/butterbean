# Butterbean

A self-hosted shopping list, recipe collector and meal planner for your phone. It works offline, syncs between devices as you type, and lets you share each list with other people.

Butterbean is being built in stages. So far there are shared shopping lists, recipe books, meal plans and households; [the plan](docs/plan.md) says what comes next.

- One binary with everything inside, and one SQLite file for the data
- Recipes [imported from websites](docs/architecture.md#online-only-features) and [from AnyList](docs/anylist.md)
- [AI assistants](#let-an-assistant-tidy-up-your-recipes) such as Claude can tidy up your recipes, if you let them
- Installable web app that opens and works without a connection
- Sign-in through your own OpenID Connect provider, such as [PocketID](https://pocket-id.org), with [passkeys](#passkeys), or both

## Run it

You need https for both Butterbean and the login provider, because browsers only allow offline apps on https (or on localhost). To do without a login provider, see [passkeys](#passkeys).

1. In PocketID, create an OIDC client with the callback URL `https://food.example.com/auth/callback`, using your own address. Limit the client to a user group if not everyone should get in.
2. Build the image and start it:

   ```sh
   docker build -t butterbean .
   docker run -d --name butterbean -p 127.0.0.1:8080:8080 -v butterbean:/data \
     -e BUTTERBEAN_URL=https://food.example.com \
     -e BUTTERBEAN_OIDC_ISSUER=https://id.example.com \
     -e BUTTERBEAN_OIDC_CLIENT_ID=... \
     -e BUTTERBEAN_OIDC_CLIENT_SECRET=... \
     butterbean
   ```

3. Point your reverse proxy at port 8080. For Caddy that is `food.example.com { reverse_proxy localhost:8080 }`.

If you don't have PocketID yet, [compose.yaml](compose.yaml) runs the two together.

| Variable | Meaning | Default |
| --- | --- | --- |
| `BUTTERBEAN_URL` | Address people open in the browser | required |
| `BUTTERBEAN_OIDC_ISSUER` | Address of the login provider | required without passkeys |
| `BUTTERBEAN_OIDC_CLIENT_ID` | | required without passkeys |
| `BUTTERBEAN_OIDC_CLIENT_SECRET` | Leave out for a public client | |
| `BUTTERBEAN_OIDC_CLIENT_SECRET_FILE` | File to read the secret from instead | |
| `BUTTERBEAN_PASSKEYS` | `on` to let people sign in with passkeys | `off` |
| `BUTTERBEAN_SETUP_CODE` | A secret of 16 characters or more, for creating the first account with a passkey | |
| `BUTTERBEAN_SETUP_CODE_FILE` | File to read the code from instead | |
| `BUTTERBEAN_DB` | Database file | `butterbean.db`, in Docker `/data/butterbean.db` |
| `BUTTERBEAN_ADDR` | Address to listen on | `:8080` |
| `BUTTERBEAN_SESSION_TTL` | How long a device stays signed in | `2160h` (90 days) |
| `BUTTERBEAN_OFFERS` | `off` to never read offers from store chains' websites. When `on`, that's only done for stores people choose. | `on` |
| `BUTTERBEAN_PRIMAT_KEY` | API key from [Primat](https://primat.nu/data), for offers at Hemköp and ICA and for ordinary prices in recipe costs. The free plan is enough for a household. Ingredient names are sent to Primat, but nothing about people. | |
| `BUTTERBEAN_PRIMAT_KEY_FILE` | File to read the key from instead | |

Blocking someone in the login provider stops them from signing in again, but a device that is signed in stays so until its session ends. Remove them from your lists and households too.

### Passkeys

With passkeys, people sign in with their face, finger or screen lock, and you need no login provider:

```sh
docker run -d --name butterbean -p 127.0.0.1:8080:8080 -v butterbean:/data \
  -e BUTTERBEAN_URL=https://food.example.com \
  -e BUTTERBEAN_PASSKEYS=on \
  -e BUTTERBEAN_SETUP_CODE=... \
  butterbean
```

Make up a setup code, for example with `openssl rand -hex 16`. Open Butterbean and use it to create the first account. After that the code does nothing.

- **Others need an invitation** to a list, recipe book, meal plan or household, which creates their account too. Anyone with an account can invite people to what they own, so accounts can spread beyond those you know. If you also have a login provider, invited people don't need an account there.
- **On another device,** the passkey is often there already, as Apple, Google and password managers copy them. Otherwise go to Account, then Passkeys, and make a link.
- **Lost every passkey?** Make a link that lets them add a new one. It gets whoever opens it into the account, so send it to the right person:

  ```sh
  docker exec butterbean /butterbean recover Anna
  ```

- **Keep the address.** Passkeys belong to the host name in `BUTTERBEAN_URL`, and stop working if that changes. An IP address doesn't work.
- **With both,** people who sign in through the provider can add a passkey to the same account. It keeps working if you block them in the provider.

### Back up and restore

Everything, photos included, is in the database file. This copies it safely while Butterbean is running, and replaces the previous copy once the new one is complete:

```sh
butterbean backup backup.db                                # the binary
docker exec butterbean /butterbean backup /data/backup.db  # Docker
```

Run it daily from cron or your NAS, and have your usual backup tool take the copy to another machine. Don't copy the live `butterbean.db` itself, as the latest changes may be in the files next to it.

To restore, stop Butterbean, delete `butterbean.db-wal` and `butterbean.db-shm`, put the copy in place of `butterbean.db`, and start it again. Devices then send edits they hadn't synced yet, but not what the server had already confirmed after the backup. The same goes for photos.

### Move to another server

To take a household from one Butterbean to another, whichever way each of them runs:

1. Update both to the latest version.
2. On the old one, go to Account, then Export and import, and press "Export". You get one file with your households, lists, recipe books and meal plans, photos included. You can leave some of them out. The file isn't encrypted, so keep it private.
3. On the new one, go to the same page and choose the file. If you have a household there already, you can add everything to that one.
4. Keep Butterbean open until Account says that it's up to date and no photos are waiting.

It makes a copy, so importing a file twice gives you everything twice, and later changes on the old server don't follow. Your own ratings stay yours. Those of others still count, but as someone else's, since accounts don't move: invite people to the new household again. Something that several households use is only shared with one of them afterwards.

You can also import a file where it was exported, to go back to how things were. Choose "Replace it" there, and Butterbean shows what will be deleted before it does anything. Sharing and ratings stay.

On Cloudflare's free plan, importing a few hundred recipes takes roughly a third of the database writes allowed in a day, so don't repeat it many times on the same day.

### Let an assistant tidy up your recipes

Butterbean is an [MCP](https://modelcontextprotocol.io) server, so an AI assistant can work on your recipes: correct and tag them, group ingredients under headings, write down how to prepare each ingredient for when you cook, and choose shopping categories. It can't delete recipes, and gets nothing else of yours, such as lists and meal plans.

- **In Claude,** add a custom connector with the address `https://food.example.com/mcp`, using your own. Claude on the web and on phones connects from Anthropic's servers, so Butterbean has to be reachable from the internet.
- **In Claude Code,** run `claude mcp add --transport http butterbean https://food.example.com/mcp`, and then `/mcp` to sign in.

Butterbean then asks you to allow it. What the assistant reads goes to whoever runs it. It can change every recipe that you can, and there's no undo, so [export](#move-to-another-server) your recipes before you have it go through all of them. Under Account, then AI assistants, you see what's connected and can remove it.

## Run it on Cloudflare instead

If you have no server, Butterbean also runs on [Cloudflare Workers](https://workers.cloudflare.com), database included. A household should fit in the free plan. This is new, so keep a copy of what you can't lose.

You need a Cloudflare account and a copy (fork) of this repository on GitHub. No terminal is needed, so a phone will do.

1. In Cloudflare, open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages). The address will be `https://butterbean.<your subdomain>.workers.dev`. To change the subdomain, do it now: passkeys stop working if the address changes.
2. Choose "Create application", then GitHub, and pick the repository. Set:

   | | |
   | --- | --- |
   | Project name | `butterbean` |
   | Build command | `make -C .. worker` |
   | Deploy command | `npx wrangler deploy` |
   | Path, under "Advanced settings" | `/cloudflare` |

   Leave "Enable Preview builds" off, and press "Deploy".
3. In the Worker's settings, under "Variables and Secrets", add a secret called `BUTTERBEAN_SETUP_CODE`. Make up at least 16 characters that nobody can guess.
4. Open the address, enter your name and the setup code, and create your passkey. After that the code does nothing.

Passkeys are on by default here, unless you set up a login provider. Cloudflare builds and deploys every change to `main` by itself.

With a terminal, Go, Node 22 and make, this does the same:

```sh
make worker
cd cloudflare
npx wrangler login
npx wrangler deploy
npx wrangler secret put BUTTERBEAN_SETUP_CODE
```

- **Settings** are the variables above, except those about files, the database and the address to listen on. Change them in the dashboard, under the Worker's settings. They stay when a new version is deployed.
- **Lost every passkey?** Set `BUTTERBEAN_RECOVER` to the person's name and open Butterbean. The link is then in the Worker's logs. Remove the setting afterwards, as it makes a new link every time Butterbean starts.
- **Backups:** Cloudflare can take the database back to any moment in the last 30 days, but there's no `backup` command. An [export](#move-to-another-server) is a copy you can keep, and also how to move to a server of your own or back.
- **Use one address.** Butterbean remembers the first one that's opened. If you want a domain of your own, set it up before that, or set `BUTTERBEAN_URL` to it before anyone creates a passkey.

## Work on it

You need Go, Node 22 and make.

```sh
make dev-login   # a login provider that lets you in under any name
make dev         # in another terminal: the app on http://localhost:8080
make check test  # formatting, types, unit tests
make e2e         # browser tests against the real binary
make e2e-worker  # the same against the version for Cloudflare
```

Read [the architecture](docs/architecture.md) first, then [how to add a synced entity](docs/adding-an-entity.md), which most features start with.
