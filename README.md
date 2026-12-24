# Gift Master

Wish lists, a gift tracker and Secret Santa in one place, for families and friends. People post what they'd like, gift-givers tick items off and keep track of what they're buying, and **nobody ever sees what is being bought for them**.

Nobody needs an account. You share one link. It runs on free plans (Vercel and Supabase), and you can host your own copy by following the steps below.

(This project started as Gift List; the repository still has that name.)

**[Try the live demo](https://gift-list-demo.vercel.app)**. Changes you make there are saved only in your own browser.

| Who are you? | A list | Add an item | Settings |
|---|---|---|---|
| ![Entry screen](docs/entry.png) | ![List screen](docs/list.png) | ![Add item screen](docs/add-item.png) | ![Settings screen](docs/settings.png) |

| Home, in December | Secret Santa |
|---|---|
| ![Home screen](docs/home.png) | ![Secret Santa screen](docs/santa.png) |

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
- **A giving tracker.** Each person with a list also gets a private "Gifts I'm giving" side: who they're buying for, budgets, links, order and delivery status (including which place a gift was delivered to), and what still needs wrapping. See [The giving tracker](#the-giving-tracker).
- **Lists for an occasion.** A list can say what it's for ("Christmas 2026"). When that day has passed, its owner can start it fresh: what was bought comes off, and everything else carries over to the next occasion. See [Wish lists and occasions](#wish-lists-and-occasions).
- **Secret Santa.** Start a name draw at its own link, such as `yoursite.com/2026-doggos`. Nobody is shown who has whom, and the gift for the person you drew lands in your Giving list. See [Secret Santa](#secret-santa).
- **A home screen that follows the season.** A countdown to Christmas with what's spent, still to buy, on the way and left to wrap; the rest of the year, the birthdays and occasions coming up. See [The home screen](#the-home-screen).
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
4. Click **New query** again and do the same with [`supabase/tracker.sql`](supabase/tracker.sql). This adds the giving tracker. You can skip it: the wish lists work without it, and the tracker simply stays hidden.
5. Do the same with [`supabase/wishlists.sql`](supabase/wishlists.sql) (it needs `tracker.sql` first). This adds occasions to lists and keeps purchases on your own list from being sent to your browser. You can skip this one too, and the site works as it did before.
6. Do the same with [`supabase/santa.sql`](supabase/santa.sql) (it needs the three files above first). This adds Secret Santa. You can skip it, and the Secret Santa link simply doesn't appear.
7. Do the same with [`supabase/seasons.sql`](supabase/seasons.sql). This adds the home screen, optional birthdays and the "Lately" feed. You can skip it, and people land on the wish lists as before.
8. Optional: [`supabase/plan.sql`](supabase/plan.sql), only if you want a free version with a paid unlock. See [A free version with a one-time unlock](#a-free-version-with-a-one-time-unlock-optional). Without it, nothing is limited.
9. Open **Project Settings**, then **API**. Keep this page open. You'll need two values from it in the next step:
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

## The giving tracker

Anyone with a list can tap **Gifts I'm giving** and enter their PIN. It is the first part of Gift Master, a planned merge of this app with a Secret Santa app.

- **People you buy for.** Add anyone, whether or not they use the site (Mom, Uncle Bob). Give each a budget per occasion and see what's spent, what's still to buy and what's left.
- **Gifts.** A link (smart fill works here too), price, note, and a status that moves along: Idea, To buy, Ordered, Shipped, Delivered or Bought in person, Wrapped, Given. Returned and Cancelled are there too. The app keeps the date of each step.
- **Places.** When something is ordered or delivered you can say where: "NYC apartment", "Mom's house". A place is a label you make up, never a street address.
- **Wrap list.** Everything delivered or bought that isn't wrapped yet, filtered by place, with a rough estimate of paper, tags and time. Gift cards and experiences can be marked "no wrapping needed".
- **Giving together.** Pick who a gift is from. Everyone giving it sees it in their own tracker and can update it.
- **Claims flow in.** When someone with a list taps "I'm buying this" on another person's wish list, the gift lands in their tracker already filled in, as To buy. Undoing the claim removes it again while it's still To buy. Once it's ordered the app asks first, and the gift stays in the tracker.

If you set the site up before the tracker existed, run [`supabase/tracker.sql`](supabase/tracker.sql) once in the Supabase SQL editor. It only adds new tables (their names start with `gm_`) and one trigger; nothing existing is changed. Until you run it, the tracker stays hidden and everything else works as before.

## Wish lists and occasions

These need [`supabase/wishlists.sql`](supabase/wishlists.sql), run once in the Supabase SQL editor after `tracker.sql`. It adds one column and a few functions, and changes no existing rows. Until you run it, the site works as before and these extras stay hidden.

- **A list is for an occasion.** While editing a list, tap **Occasion** and pick one, or make a new one with a date. The occasion shows under the list's name, and gifts claimed from the list are filed under it in the giver's tracker.
- **Starting fresh.** Once the occasion's date has passed, the same screen offers **Start the list fresh**. Everything that was bought comes off the list (along with the other options in its either/or group). Wishes nobody bought stay, and so do ones that were claimed but never ordered, which become available again. The app won't do this before the date, because it shows you what you were given.
- **"Being bought" and "Bought".** A tracked claim shows as "Being bought by …" until its giver marks it ordered or bought in the tracker, then as "Bought by …".
- **Track it later.** If you marked something as bought without tracking, a **Track it** link on that item adds it to your Giving list from the same browser.

## A free version with a one-time unlock (optional)

Your own copy is unlimited, and stays that way unless you do the steps here. They are for running a copy where lists are free up to 5 things each, with one payment of about $5 to take the limit off for good.

How it works: the limit lives in the database, so it can't be skipped from the browser. Paying happens on Stripe's own page. When a payment goes through, Stripe tells your server, and only the server can unlock the site.

1. Run [`supabase/plan.sql`](supabase/plan.sql) in the Supabase SQL editor. On its own this changes nothing.
2. To switch the limit on, run `update public.gm_plan set mode = 'free';` in the same editor. (`set mode = 'unlimited'` switches it back off.)
3. Create a [Stripe](https://stripe.com) account. In Stripe, open **Developers**, then **API keys**, and copy the **Secret key**.
4. In Stripe, open **Developers**, then **Webhooks**, and add an endpoint with the address `https://your-site/api/stripe-webhook` and the event `checkout.session.completed`. Copy its **Signing secret**.
5. In Supabase, open **Project Settings**, then **API**, and copy the **service_role** key. Treat it like a password: it goes only into Vercel, never into the code.
6. In Vercel, open your project's **Settings**, then **Environment Variables**, and add:

   | Name | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | the Secret key from step 3 |
   | `STRIPE_WEBHOOK_SECRET` | the Signing secret from step 4 |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service_role key from step 5 |
   | `UNLOCK_PRICE_CENTS` | optional; `500` (five dollars) if you leave it out |

7. Redeploy. When a list reaches 5 things, **Add an item** offers the unlock.

Things to know:

- The limit and the unlock are **per site**. One copy of this app is one group of people; unlocking it unlocks every list in it. This app doesn't host many separate groups in one copy.
- Things already on a list are never removed, and editing or deleting them always works. Only adding a 6th is held back.
- Secret Santa wishes and the giving tracker are not limited.
- Try the whole flow with Stripe's test keys before using live ones.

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

If `SUPABASE_URL` and `SUPABASE_ANON_KEY` aren't set, the app runs in demo mode: it loads sample lists, and every change is saved only in that visitor's browser. Nobody else sees it. A "Reset" link restores the sample data. The demo admin passcode is `1234`. The demo covers every part of the app: wish lists, the giving tracker, the home screen, and a sample Secret Santa at `/family-secret-santa` (organizer passcode `1234`). The demo is never limited to 5 things.

To host a public demo with smart fill, set `DEMO_MODE=1`, add an `ANTHROPIC_API_KEY` (use a separate key with a low spend limit), and add the two Supabase variables so the daily smart fill counters are stored reliably. In demo mode the database is used only for those counters.

## Try it on your own computer

You need [Node.js](https://nodejs.org) 18 or newer. In a terminal, from this folder:

```
node dev-server.js
```

Then open `http://localhost:3000`. With no environment variables set, it runs in demo mode.

## Secret Santa

This needs [`supabase/santa.sql`](supabase/santa.sql), run once in the Supabase SQL editor after the other three files. It only adds things, and changes no existing rows.

- **One link per group.** Open `yoursite.com/santa`, name the group and choose an organizer passcode. The group gets its own link, such as `yoursite.com/2026-doggos`. One site can hold many groups.
- **People add themselves.** Anyone with the link can add their name and a few wishes until names are drawn. The organizer can also add people, and set "can't be matched with" rules for couples.
- **The draw is secret.** The organizer taps **Draw names**. Everyone gets one person, never themselves. Matches are only ever sent one person at a time, so nobody, including the organizer, sees the full list.
- **Connect your PIN.** Someone who also has a wish list on the site can connect their name to their PIN. From then on, that name opens only with the PIN, the gift for the person they drew appears in their Giving list under the group's own occasion and with its budget, and their Secret Santa sees their regular wish list instead of a separate one.
- **"I've got my gift".** Everyone can see how many people are ready. For a connected person it turns on by itself when they mark the gift ordered or bought in their Giving list.
- **Resetting.** The organizer can reset the draw. Gifts it put in Giving lists are removed if nothing has been ordered yet; anything already ordered stays.

### Moving from the stand-alone Secret Santa app

If this database also holds the older stand-alone Secret Santa app's tables (their names start with `ss_`):

1. Run [`supabase/santa-copy.sql`](supabase/santa-copy.sql) once, after `santa.sql`. It copies every group with its people, draw, rules, wishes and organizer passcode to the same link name here. It only reads the old tables, so the old site keeps working, and it is safe to run again: anything already copied is left alone.
2. To send old links here, put the redirects in [`docs/santa-forward.json`](docs/santa-forward.json) into the old site's `vercel.json` (replace `YOUR-GIFT-SITE` with this site's address) and redeploy the old site. `old-site.com/2026-doggos` then opens `yoursite.com/2026-doggos`.

After the move, each person picks their name once more on the new address, because a browser remembers that per site.

## The home screen

This needs [`supabase/seasons.sql`](supabase/seasons.sql), run once after the other files. It adds two optional columns and one table, and changes no existing rows. People with a name on the site land here after picking who they are.

- **Holiday season (November 1 to January 6).** A countdown to Christmas. Once your PIN is entered: what you've spent against your budgets, how many gifts are still to buy, on the way and left to wrap, your Secret Santas, and a prompt to share your list.
- **The rest of the year.** The birthdays and dated occasions in the next six months, each with a countdown, a link to the person's list, and whether you've got a gift yet.
- **January.** A recap of the season: gifts given, total spent against budget, and how many deliveries arrived in time.
- **Reminders.** Two weeks before someone's birthday, a note says so, and whether your gift is bought. From December 1 to 20, a note reminds you that most stores need online orders by about December 18. These appear on the home screen; the app sends no email or texts.
- **Birthdays are optional, and month and day only.** Each person adds their own with their PIN (the link at the bottom of the home screen), and can remove it. The year is never asked for or stored.
- **Lately.** A short feed: "3 things added to Cassie's list", "Names drawn for 2026 Doggos". Purchases are never written to it, so it can't spoil a surprise.

Birthdays, upcoming dates and the feed show without a PIN. Everything about the gifts you're giving comes from the giving tracker and shows only after your PIN.

## How privacy works, and its limits

This app is built for people who trust each other. It keeps surprises from being spoiled by accident. It is not built to stop someone determined to peek.

- **Picking who you are is on the honor system.** Anyone can tap any name. The confirmation step exists to prevent honest mistakes.
- **Purchases on your own list aren't sent to you.** With `wishlists.sql` in place, the page tells the server who you picked and the server leaves out what has been bought on your own lists, so it is no longer sitting in your browser. This is still the honor system, not a lock: the server takes your word for who you are, so someone determined could ask as a guest and see it. Closing that needs real sign-in. Without `wishlists.sql`, purchase information is sent to every visitor and hidden by the page only.
- **The giving tracker is hidden by the server.** Unlike wish-list purchases, tracker gifts are only ever sent to the people giving them, after their PIN is checked. The person a gift is for can't load it, even with their own PIN, and neither can the admin passcode. One gap remains: a gift claimed from a wish list still leaves the usual purchase mark on that list, which is protected only as described above.
- **Secret Santa names are on the honor system until connected.** Anyone with a group's link can tap any name that has no PIN and see who that person drew. Connecting a name to a PIN closes that. Matches never leave the database except to the one person they belong to.
- **A PIN is a light lock.** Four to eight digits, with a 15-minute lockout after five wrong tries, is right for a family and wrong for strangers. Don't put this on the open internet for people you don't know.
- **Editing is protected for real.** The database tables can't be read or written directly. Every change goes through a database function that checks the admin passcode or the owner's PIN. Passcodes and PINs are stored hashed, and five wrong tries locks that code for 15 minutes.
- **Undo is tied to the device.** Whoever marks an item as bought can undo it from the same browser. Nobody else can.
- **No personal data is required.** A gift-giver's name and note are optional, and the app never asks for contact details.
- **Photos come from the store's website or from you.** If a store removes or blocks its photo, the item simply shows without one. Photos you upload are shrunk in your browser first and stored in your database.

## How it's built

There is no build step and no framework. That keeps it easy to read and easy to host.

```
index.html          the page
styles.css          the look
app.js              the wish-list screens, plus the demo and live data stores
tracker.js          the giving tracker: its screens and its half of both data stores
santa.js            Secret Santa: its screens and its half of both data stores
home.js             the home screen that follows the season, and its half of both data stores
api/config.js       tells the page whether to run in demo or live mode
api/smart-fill.js   reads a product page and asks Claude for the item details
api/checkout.js     starts the one-time unlock payment on Stripe's page (optional)
api/stripe-webhook.js  hears from Stripe when a payment goes through, and unlocks the site (optional)
api/keep-alive.js   one tiny daily database call, so a free Supabase project doesn't pause
vercel.json         tells Vercel to call keep-alive once a day, and to serve the app at Secret Santa links
supabase/schema.sql the wish-list tables and the functions that guard them
supabase/tracker.sql the giving tracker's tables and functions (run after schema.sql)
supabase/wishlists.sql  occasions for lists and viewer-aware wish lists (run after tracker.sql)
supabase/santa.sql  Secret Santa's tables and functions (run after wishlists.sql)
supabase/seasons.sql  birthdays and the feed for the home screen (run last)
supabase/plan.sql   the free version's 5-item limit and the unlock (optional)
supabase/santa-copy.sql  one-time copy from the older stand-alone Secret Santa app (optional)
docs/santa-forward.json  redirects for the older Secret Santa site, to send its links here
dev-server.js       a tiny local server for trying it on your computer
```

## Ideas for later

- Let the admin clear a purchase that was marked by mistake
- Drag to reorder items
- Whole-list hiding (a list one person can't see at all)
- Email or text reminders (for a sale about to end, a birthday two weeks out)

## License

MIT. See [LICENSE](LICENSE).
