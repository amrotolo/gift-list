# Gift List

A shared gift list for families and friends. People post what they'd like, gift-givers tick items off, and **the people with a list never see what has been bought for them**.

Nobody needs an account. You share one link.

**[Try the live demo](https://gift-list-demo.vercel.app)**. Changes you make there are saved only in your own browser.

| Who are you? | A list | Add an item | Settings |
|---|---|---|---|
| ![Entry screen](docs/entry.png) | ![List screen](docs/list.png) | ![Add item screen](docs/add-item.png) | ![Settings screen](docs/settings.png) |

## Why I built it

On Cyber Monday 2026, my wife and I wanted to send our Christmas lists to family while the sales were still on. The usual options had the usual problems: a shared note lets you see who bought what, and most gift-list sites make every aunt and uncle create an account. I built this in an evening with Claude, then cleaned it up so anyone can run their own copy.

## What it does

- **Up to 10 lists.** A list can belong to one person or several (for example, a couple's shared list).
- **Surprises stay hidden.** When you open the site you pick who you are. On your own list, purchases are hidden. On everyone else's list, you can see what has been bought and tick things off.
- **No accounts for gift-givers.** Tap "I'm buying this". Adding your name and a note is optional.
- **Clear prices and sales.** Each item shows the current price, the usual price, the percent off, and when the sale ends ("Sale ends today", "4 days left").
- **Smart fill (optional).** Paste a product link and the app fills in the name, price, sale and photo for you. If a store blocks the read, the app says which store, so you know the link wasn't the problem.
- **Either/or groups.** Link two or more items when you only want one of them. They're shown together with an "OR" between them, and once one is bought the others are marked as no longer needed.
- **Photos.** Smart fill picks up the store's photo when it can. You can also add your own, which the app shrinks to a small picture and saves with the item.
- **A PIN per person.** Each list owner sets a PIN, and only that PIN (or the admin passcode) can change their list.
- **Demo mode.** With no database connected, the app runs entirely in the visitor's browser with sample data.

## Set up your own copy

You'll need three free accounts: [GitHub](https://github.com), [Supabase](https://supabase.com) (the database) and [Vercel](https://vercel.com) (the hosting). No coding is required. Allow about 15 minutes.

### 1. Copy this repository

Click **Fork** at the top of this page. You now have your own copy under your GitHub account.

### 2. Create the database

1. In Supabase, click **New project**. Give it any name and wait for it to finish setting up.
2. Open **SQL Editor** in the left menu and click **New query**.
3. Open [`supabase/schema.sql`](supabase/schema.sql) from this repository, copy everything in it, paste it into the editor and click **Run**. You should see "Success".
4. Open **Project Settings**, then **API**. Keep this page open. You'll need two values from it in the next step:
   - the **Project URL**
   - the **anon public** key

### 3. Put it online

1. In Vercel, click **Add New**, then **Project**, and import your copy of this repository.
2. Leave the build settings alone. Under **Framework Preset**, choose **Other**.
3. Open **Environment Variables** and add these two:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | the Project URL from Supabase |
   | `SUPABASE_ANON_KEY` | the anon public key from Supabase |

4. Click **Deploy**. Vercel gives you a link like `your-project.vercel.app`.

### 4. Set it up

1. Open your link and tap **Settings (passcode)**.
2. **Create the admin passcode straight away.** Whoever opens Settings first gets to set it, so do this before you share the link.
3. Set the site title, tap **Add a list**, name it, and add the person or people it belongs to. Repeat for each list.
4. Tap **Save settings**.

### 5. Fill in the lists

Each person opens the link, picks their name, opens their own list and taps **Edit my list**. The first time, they create a PIN. Then they add items.

### 6. Share the link

Send the link to family and friends. They pick "Someone else", or their own name if they have a list too.

## Smart fill (optional)

Smart fill reads a product page and uses one small Claude call to pick out the item's details. It costs a little per use, so it's off until you add a key.

1. Create an Anthropic API key (the [Claude developer docs](https://docs.claude.com) explain how). Set a monthly spend limit on it while you're there.
2. In Vercel, open your project's **Settings**, then **Environment Variables**, and add `ANTHROPIC_API_KEY` with your key as the value.
3. Redeploy the project (**Deployments**, then the menu on the latest one, then **Redeploy**).

What to expect:

- It's best effort. Some large stores block automated page reads. When that happens the app names the store and asks you to type the details in.
- Most product pages don't say when a sale ends. Smart fill only sets an end date when the page states one.
- Always check the filled-in details before saving.

Optional settings, all environment variables:

| Name | What it does | Default |
|---|---|---|
| `SMARTFILL_DAILY_LIMIT` | Smart fills allowed per visitor per day | 40 (3 in demo mode) |
| `SMARTFILL_GLOBAL_DAILY_LIMIT` | Smart fills allowed per day across everyone | 200 |
| `SMARTFILL_MODEL` | Which Claude model to use | `claude-haiku-5-5` |
| `DEMO_MODE` | Set to `1` to force demo mode even when a database is configured | off |

## Demo mode

If `SUPABASE_URL` and `SUPABASE_ANON_KEY` aren't set, the app runs in demo mode: it loads sample lists, and every change is saved only in that visitor's browser. Nobody else sees it. A "Reset" link restores the sample data. The demo admin passcode is `1234`.

To host a public demo with smart fill, set `DEMO_MODE=1`, add an `ANTHROPIC_API_KEY` (use a separate key with a low spend limit), and add the two Supabase variables so the daily smart fill counters are stored reliably. In demo mode the database is used only for those counters.

## Try it on your own computer

You need [Node.js](https://nodejs.org) 18 or newer. In a terminal, from this folder:

```
node dev-server.js
```

Then open `http://localhost:3000`. With no environment variables set, it runs in demo mode.

## How privacy works, and its limits

This app is built for people who trust each other. It keeps surprises from being spoiled by accident. It is not built to stop someone determined to peek.

- **Picking who you are is on the honor system.** Anyone can tap any name. The confirmation step exists to prevent honest mistakes.
- **Purchases are hidden by the page, not by the server.** The server doesn't know who is looking, so it sends purchase information to every visitor and the page hides it on your own list. A technical person could find it in their browser's developer tools.
- **Editing is protected for real.** The database tables can't be read or written directly. Every change goes through a database function that checks the admin passcode or the owner's PIN. Passcodes and PINs are stored hashed, and five wrong tries locks that code for 15 minutes.
- **Undo is tied to the device.** Whoever marks an item as bought can undo it from the same browser. Nobody else can.
- **No personal data is required.** A gift-giver's name and note are optional, and the app never asks for contact details.
- **Photos come from the store's website or from you.** If a store removes or blocks its photo, the item simply shows without one. Photos you upload are shrunk in your browser first and stored in your database.

## How it's built

There is no build step and no framework. That keeps it easy to read and easy to host.

```
index.html          the page
styles.css          the look
app.js              all the screens, plus the demo and live data stores
api/config.js       tells the page whether to run in demo or live mode
api/smart-fill.js   reads a product page and asks Claude for the item details
supabase/schema.sql the database tables and the functions that guard them
dev-server.js       a tiny local server for trying it on your computer
```

## Ideas for later

- Let the admin clear a purchase that was marked by mistake
- Drag to reorder items
- Whole-list hiding (a list one person can't see at all)
- Email or text reminders when a sale is about to end

## License

MIT. See [LICENSE](LICENSE).
