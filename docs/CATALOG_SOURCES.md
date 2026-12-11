# Where the shipped catalog comes from

Source: official PlayStation Blog posts "PlayStation Plus Game Catalog for <month>" (blog.playstation.com), read on 2026-12-11:

| Month | Post date | Extra-section titles |
|---|---|---|
| August 2026 | 2026-08-12 | 8 |
| September 2026 | 2026-09-09 | 8 |
| October 2026 | 2026-10-14 | 7 |
| November 2026 | 2026-11-10 | 8 |
| December 2026 | 2026-12-09 | 7 |

Only the "Extra and Premium Game Catalog" section of each post is used. Premium-only titles (e.g. Ratchet & Clank, Soul Reaver 2) are excluded.

What is taken from the post: title, platforms, availability date. What is added by the editor: `genre` only.

How dates are handled: `addedAt` is set only when the post gives one general date. When the post gives a date only for the US/UK/Japan, no `addedAt` is stored and the description says "Israel is not mentioned". Three December titles are still upcoming (Dec 15), so they appear in Recently added only from that date.

Every record: `tier EXTRA`, `status ANNOUNCED_NOT_VERIFIED`, `evidence announcement`, `confidence medium`. The database and the validator reject `VERIFIED_AVAILABLE` without official/manual evidence and a verification date.

Known gaps: this is a snapshot of monthly additions, not the full library (earlier months and older titles are missing); games may have left since; the posts contain an apparent typo (the December post's intro says "November"); regional lineups for Israel are unconfirmed. Not used: gamesnitch.net (terms not reviewed), any scraping.

Updating: add the new month to `POSTS` and `G` in `scripts/build_announced.py`, run it, review the diff, rebuild.
