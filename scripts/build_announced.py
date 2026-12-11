#!/usr/bin/env python3
"""Generates public/catalog/il.json from OFFICIAL PlayStation Blog "PlayStation Plus Game Catalog for <month>" posts.

What this data IS: games the official blog announced for the Extra + Premium Game Catalog, Aug-Dec 2026.
What it is NOT: proof that a game is available in Israel today. Each post says the lineup "may differ by region" and only
names the US, UK and Japan for dated exceptions. Games can also leave the catalog without a post. So every record is
  status = ANNOUNCED_NOT_VERIFIED, evidence = announcement, tier = EXTRA (as written by the post's "Extra and Premium" section).
Only facts stated in the posts are used: title, platforms, availability date (and where it applies). `addedAt` is set only
when the post gives ONE general date (no regional restriction). The `genre` is an editorial label (not from the post).
No developer, publisher, cover, trailer, age rating, or removal date is included, because the posts do not state them.
Premium-only titles are excluded on purpose.
"""
import json, os, re, datetime

P = "https://blog.playstation.com/2026/"
POSTS = {
 "2026-08": ("PlayStation Blog - Game Catalog for August 2026", P + "08/12/playstation-plus-game-catalog-for-august-helldivers-2-kingdom-come-deliverance-ii-vampire-survivors-hell-is-us-and-more/", "2026-08-12"),
 "2026-09": ("PlayStation Blog - Game Catalog for September 2026", P + "09/09/playstation-plus-game-catalog-for-september-runescape-dragonwilds-wwe-2k26-ball-x-pit-date-everything-and-more/", "2026-09-09"),
 "2026-10": ("PlayStation Blog - Game Catalog for October 2026", P + "10/14/playstation-plus-game-catalog-for-october-mafia-the-old-country-horizon-forbidden-west-mycopunk-and-more/", "2026-10-14"),
 "2026-11": ("PlayStation Blog - Game Catalog for November 2026", P + "11/10/playstation-plus-game-catalog-for-november-death-stranding-2-on-the-beach-like-a-dragon-pirate-yakuza-in-hawaii-atomfall-dragon-quest-iii-hd-2d-remake-and-more/", "2026-11-10"),
 "2026-12": ("PlayStation Blog - Game Catalog for December 2026", P + "12/09/playstation-plus-game-catalog-for-december-astro-bot-mass-effect-legendary-edition-dynasty-warriors-origins-and-more/", "2026-12-09"),
}
# month, title, platforms, genre(editorial), date, scope   scope: "all" = one general date, "usukjp" = date given only for US/UK/Japan, or text
G = [
 ("2026-12","Astro Bot",["PS5"],"platformer","2026-12-15","all"),
 ("2026-12","Mass Effect Legendary Edition",["PS4"],"rpg","2026-12-15","all"),
 ("2026-12","Dynasty Warriors: Origins",["PS5"],"action","2026-12-15","all"),
 ("2026-12","LEGO Party!",["PS5","PS4"],"family","2026-12-22","usukjp"),
 ("2026-12","Marvel Cosmic Invasion",["PS5","PS4"],"action","2026-12-22","usukjp"),
 ("2026-12","The Alters",["PS5"],"adventure","2026-12-09","usuk+jp"),
 ("2026-12","Tales of the Shire: A The Lord of the Rings Game",["PS5"],"simulation","2026-12-22","usukjp"),
 ("2026-11","Death Stranding 2: On the Beach",["PS5"],"adventure","2026-11-17","all"),
 ("2026-11","Like a Dragon: Pirate Yakuza in Hawaii",["PS5","PS4"],"action","2026-11-24","usukjp"),
 ("2026-11","Atomfall",["PS5","PS4"],"action","2026-11-17","all"),
 ("2026-11","Dragon Quest III HD-2D Remake",["PS5"],"rpg","2026-11-17","all"),
 ("2026-11","Trepang2",["PS5"],"action","2026-11-24","usuk"),
 ("2026-11","MotoGP 26",["PS5"],"racing","2026-11-24","usuk"),
 ("2026-11","Hell Let Loose",["PS5"],"action","2026-11-11","usuk+jp"),
 ("2026-11","Cricket 26 - The Official Game of the Ashes",["PS5","PS4"],"sports","2026-11-24","usuk"),
 ("2026-10","Mafia: The Old Country",["PS5"],"action","2026-10-20","all"),
 ("2026-10","Horizon Forbidden West",["PS5","PS4"],"rpg","2026-10-20","all"),
 ("2026-10","Mycopunk",["PS5"],"action","2026-10-20","all"),
 ("2026-10","Poppy Playtime: Chapter 2",["PS5","PS4"],"horror","2026-10-27","usukjp"),
 ("2026-10","The Midnight Walk",["PS5"],"horror","2026-10-14","usuk+jp"),
 ("2026-10","Tales of Arise - Beyond the Dawn Edition",["PS5","PS4"],"rpg","2026-10-27","usukjp"),
 ("2026-10","Monster Energy Supercross 25 - The Official Video Game",["PS5"],"racing","2026-10-27","usukjp"),
 ("2026-09","RuneScape: Dragonwilds",["PS5"],"rpg","2026-09-15","all"),
 ("2026-09","WWE 2K26",["PS5"],"sports","2026-09-15","all"),
 ("2026-09","Ball x Pit",["PS5"],"action","2026-09-22","usukjp"),
 ("2026-09","Date Everything!",["PS5"],"simulation","2026-09-09","usuk+jp"),
 ("2026-09","Slitterhead",["PS5","PS4"],"horror","2026-09-22","usukjp"),
 ("2026-09","Ninja Gaiden: Ragebound",["PS5","PS4"],"platformer","2026-09-29","usukjp"),
 ("2026-09","Dungeons of Hinterberg",["PS5","PS4"],"adventure","2026-09-29","usukjp"),
 ("2026-09","Sniper Elite: Resistance",["PS5","PS4"],"action","2026-09-29","usukjp"),
 ("2026-08","Helldivers 2",["PS5"],"action","2026-08-12","all"),
 ("2026-08","Kingdom Come: Deliverance II",["PS5"],"rpg","2026-08-18","all"),
 ("2026-08","Vampire Survivors",["PS5","PS4"],"action","2026-08-18","all"),
 ("2026-08","Hell is Us",["PS5"],"adventure","2026-08-25","usukjp"),
 ("2026-08","Umamusume Pretty Derby - Party Dash",["PS4"],"racing","2026-08-25","usukjp"),
 ("2026-08","Two Point Museum",["PS5"],"simulation","2026-08-25","usukjp"),
 ("2026-08","Metro Exodus",["PS5","PS4"],"action","2026-08-25","usukjp"),
 ("2026-08","Dying Light 2",["PS5","PS4"],"action","2026-08-25","usukjp"),
]
MONTH_EN = {"08":"August","09":"September","10":"October","11":"November","12":"December"}
MONTH_HE = {"08":"באוגוסט","09":"בספטמבר","10":"באוקטובר","11":"בנובמבר","12":"בדצמבר"}
SCOPE_EN = {"all": "{d} (no regional exception stated)", "usukjp": "{d} in the US, UK and Japan only; Israel is not mentioned", "usuk": "{d} in the US and UK only; Israel is not mentioned", "usuk+jp": "{d} in the US and UK (Japan a day later); Israel is not mentioned"}
SCOPE_HE = {"all": "{d} (ללא חריגה אזורית בהודעה)", "usukjp": "{d} בארה\"ב, בריטניה ויפן בלבד; ישראל לא מוזכרת", "usuk": "{d} בארה\"ב ובבריטניה בלבד; ישראל לא מוזכרת", "usuk+jp": "{d} בארה\"ב ובבריטניה (ביפן יום אחרי); ישראל לא מוזכרת"}

def slug(t): return re.sub(r"[^a-z0-9]+", "-", t.lower().replace("&", "and")).strip("-")

out = []
for month, title, plats, genre, date, scope in G:
    name, url, posted = POSTS[month]
    mm = month[5:]
    rec = {
        "id": slug(title), "title": title, "genre": genre, "subgenres": [], "platforms": plats,
        "region": "IL", "tier": "EXTRA", "status": "ANNOUNCED_NOT_VERIFIED", "confidence": "medium",
        "source": {"name": name, "url": url, "evidence": "announcement"},
        "description": f"Listed in the official PlayStation Blog post of {posted} for the {MONTH_EN[mm]} Game Catalog (Extra and Premium). Availability date in the post: " + SCOPE_EN[scope].format(d=date) + ". The post states that lineups may differ by region, so availability in Israel is not confirmed.",
        "descriptionHe": f"מופיע בפוסט הרשמי של PlayStation Blog מ-{posted} על קטלוג המשחקים {MONTH_HE[mm]} (Extra ו-Premium). תאריך הזמינות בפוסט: " + SCOPE_HE[scope].format(d=date) + ". הפוסט מציין שהרשימה עשויה להשתנות בין אזורים, ולכן הזמינות בישראל לא אושרה.",
        "tags": [],
    }
    if scope == "all": rec["addedAt"] = date  # one general date and no regional exception
    out.append(rec)

ids = [r["id"] for r in out]
assert len(ids) == len(set(ids)), "duplicate ids"
path = os.path.join(os.path.dirname(__file__), "..", "public", "catalog", "il.json")
doc = {
    "region": "IL", "dataMode": "imported",
    "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    "note": "Games announced in official PlayStation Blog Game Catalog posts (Aug-Dec 2026). Not verified for Israel.",
    "games": out,
}
with open(path, "w", encoding="utf-8") as f: json.dump(doc, f, ensure_ascii=False, indent=1)
print(f"wrote {len(out)} records, {sum(1 for r in out if 'addedAt' in r)} with a general add date")
