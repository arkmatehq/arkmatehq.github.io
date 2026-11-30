# Setting up accounts (Supabase)

ArkMate's log-in, custom map locations and saved servers use a free Supabase project.
Without one the site still works; the log-in button just doesn't appear.

1. **Make a project.** At https://supabase.com, sign in and press **New project**. Use the Free plan,
   name it `arkmate`, let it generate a database password (save it somewhere safe) and pick the region
   nearest you. It takes a minute or two to start.
2. **Create the tables.** Open **SQL Editor**, then **New query**, paste in all of `setup.sql`, and press **Run**.
   It should say "Success. No rows returned". Running it again is harmless.
3. **Turn off email confirmation.** Go to **Authentication** -> **Sign In / Providers** -> **Email**, switch
   **Confirm email** off and save. ArkMate accounts have no real email address, so the confirmation could never arrive.
4. **Connect the site.** Go to **Project Settings** -> **API Keys** (or **Data API**). Copy the **Project URL** and
   the **anon / publishable** key into `js/config.js`.
   Never use the **service_role / secret** key: it bypasses every safety rule.

## Looking after accounts

- **Someone forgot their password:** Authentication -> Users -> find `<username>@users.arkmate.invalid`
  -> the menu on that row -> change the password, then tell them the new one.
- **Remove an account:** same place -> Delete user. Their locations and servers are deleted with it.
- **See or clean up data:** Table Editor -> `custom_locations` or `servers`.

## What protects the data

`setup.sql` turns on row level security, so the database itself only lets each logged-in account
see, add and remove its own rows, whatever the web page asks for. Logged-out visitors can't read either table.
Each account can have up to 1,000 locations and 50 servers.
