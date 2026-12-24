# Poker table

A private No-Limit Hold'em table for a home game. It's its own app, and it links to the [Private games ledger](https://github.com/cntln/private-games).

- **Sign-in:** the same personal links as the ledger. A device already signed in to one is signed in to the other.
- **Results:** at the end of a session the host can send everyone's buy-ins and final stacks to the ledger as a new game.
- **Engine:** `supabase/table.sql`, run in the same Supabase project after the ledger's `setup.sql`. The deck and other players' cards stay in the database and are never sent to a browser until they're shown. Whoever owns the database could look them up.
- **Pages:** `index.html`, `app.js` and `style.css`, served by GitHub Pages. `config.js` holds the database address and publishable key, which are meant to be public.
- **No server timer:** turns that run out and new hands are handled when any player's page next checks in, about once a second.

Rules: 2 to 9 players, side pots, split pots (odd cents go to the first winner left of the dealer), and a short all-in doesn't reopen the betting. Everyone still in at a showdown shows their cards. Players sitting out don't post blinds.
