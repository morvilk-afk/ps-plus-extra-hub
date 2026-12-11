#!/usr/bin/env python3
"""Generates tests/fixtures/demo-il.json (DEMO fixture, used by tests only; NOT shipped).

IMPORTANT: this is NOT a verified PS Plus Extra catalog. It is a small list of well-known PlayStation titles whose
basic public facts (developer, publisher, original release date, genre) are well documented. Every record is:
  - status = UNVERIFIED, confidence = low, evidence = demo
  - tier = UNKNOWN  (we do not claim any game is in Extra)
  - without addedAt / removalDate / covers / trailers / screenshots (nothing invented)
Age ratings (PEGI) are included only where known with confidence. Replace this file via the Admin import
or a permitted data provider (see docs/DATA_PROVIDERS.md).
"""
import json, os, re, sys, datetime

# id, title, developer, publisher, release, genre, subgenres, platforms, ageMin, pMin, pMax, online, local, tags
G = [
 ("God of War","Santa Monica Studio","Sony Interactive Entertainment","2018-04-20","action",["adventure"],["PS4"],18,1,1,False,False,["story"]),
 ("God of War Ragnarök","Santa Monica Studio","Sony Interactive Entertainment","2022-11-09","action",["adventure"],["PS4","PS5"],18,1,1,False,False,["story"]),
 ("Horizon Zero Dawn","Guerrilla Games","Sony Interactive Entertainment","2017-02-28","rpg",["action"],["PS4"],16,1,1,False,False,["open-world","story"]),
 ("Horizon Forbidden West","Guerrilla Games","Sony Interactive Entertainment","2022-02-18","rpg",["action"],["PS4","PS5"],16,1,1,False,False,["open-world","story"]),
 ("Ghost of Tsushima","Sucker Punch Productions","Sony Interactive Entertainment","2020-07-17","action",["adventure"],["PS4"],18,1,1,False,False,["open-world","story"]),
 ("Marvel's Spider-Man","Insomniac Games","Sony Interactive Entertainment","2018-09-07","action",["adventure"],["PS4"],16,1,1,False,False,["open-world","story"]),
 ("Marvel's Spider-Man: Miles Morales","Insomniac Games","Sony Interactive Entertainment","2020-11-12","action",["adventure"],["PS4","PS5"],16,1,1,False,False,["story"]),
 ("Ratchet & Clank: Rift Apart","Insomniac Games","Sony Interactive Entertainment","2021-06-11","platformer",["action"],["PS5"],7,1,1,False,False,["story"]),
 ("Returnal","Housemarque","Sony Interactive Entertainment","2021-04-30","action",["roguelite","shooter"],["PS5"],18,1,1,False,False,[]),
 ("Astro's Playroom","Team Asobi","Sony Interactive Entertainment","2020-11-12","platformer",["family"],["PS5"],3,1,1,False,False,["short"]),
 ("Sackboy: A Big Adventure","Sumo Digital","Sony Interactive Entertainment","2020-11-12","platformer",["family"],["PS4","PS5"],3,1,4,True,True,["co-op"]),
 ("Gran Turismo 7","Polyphony Digital","Sony Interactive Entertainment","2022-03-04","racing",["simulation"],["PS4","PS5"],3,1,1,True,None,[]),
 ("Uncharted 4: A Thief's End","Naughty Dog","Sony Interactive Entertainment","2016-05-10","adventure",["action"],["PS4"],16,1,1,True,False,["story"]),
 ("The Last of Us Part I","Naughty Dog","Sony Interactive Entertainment","2022-09-02","action",["adventure","survival"],["PS5"],18,1,1,False,False,["story"]),
 ("Death Stranding","Kojima Productions","Sony Interactive Entertainment","2019-11-08","adventure",["action"],["PS4"],18,1,1,None,None,["open-world","story"]),
 ("Detroit: Become Human","Quantic Dream","Sony Interactive Entertainment","2018-05-25","adventure",["story"],["PS4"],18,1,1,False,False,["story"]),
 ("Control","Remedy Entertainment","505 Games","2019-08-27","action",["adventure"],["PS4"],16,1,1,False,False,["story"]),
 ("Alan Wake 2","Remedy Entertainment","Epic Games Publishing","2023-10-27","horror",["adventure"],["PS5"],18,1,1,False,False,["story"]),
 ("Baldur's Gate 3","Larian Studios","Larian Studios","2023-09-06","rpg",["strategy"],["PS5"],18,1,4,True,True,["co-op","story"]),
 ("Hades","Supergiant Games","Supergiant Games","2020-09-17","action",["roguelite","indie"],["PS4","PS5"],12,1,1,False,False,["indie"]),
 ("Celeste","Maddy Makes Games","Maddy Makes Games","2018-01-25","platformer",["indie"],["PS4"],None,1,1,False,False,["indie","hidden-gem"]),
 ("Hollow Knight","Team Cherry","Team Cherry","2017-02-24","platformer",["metroidvania","indie"],["PS4"],None,1,1,False,False,["indie","hidden-gem"]),
 ("Cuphead","Studio MDHR","Studio MDHR","2017-09-29","platformer",["action","indie"],["PS4"],None,1,2,False,True,["indie","co-op"]),
 ("Stray","BlueTwelve Studio","Annapurna Interactive","2022-07-19","adventure",["indie"],["PS4","PS5"],None,1,1,False,False,["indie","short","story"]),
 ("It Takes Two","Hazelight Studios","Electronic Arts","2021-03-26","adventure",["platformer","co-op"],["PS4","PS5"],12,2,2,True,True,["co-op","story"]),
 ("Overcooked! 2","Ghost Town Games","Team17","2018-08-07","family",["simulation","party"],["PS4"],3,1,4,True,True,["co-op"]),
 ("Unravel Two","Coldwood Interactive","Electronic Arts","2018-06-09","platformer",["puzzle","family"],["PS4"],None,1,2,False,True,["co-op","short"]),
 ("Resident Evil Village","Capcom","Capcom","2021-05-07","horror",["action"],["PS4","PS5"],18,1,1,False,False,["story"]),
 ("Resident Evil 4","Capcom","Capcom","2023-03-24","horror",["action"],["PS4","PS5"],18,1,1,False,False,["story"]),
 ("Dishonored 2","Arkane Studios","Bethesda Softworks","2016-11-11","action",["adventure"],["PS4"],18,1,1,False,False,["story"]),
 ("Fallout 4","Bethesda Game Studios","Bethesda Softworks","2015-11-10","rpg",["action"],["PS4"],18,1,1,False,False,["open-world"]),
 ("The Witcher 3: Wild Hunt","CD Projekt Red","CD Projekt","2015-05-19","rpg",["action"],["PS4","PS5"],18,1,1,False,False,["open-world","story"]),
 ("A Plague Tale: Innocence","Asobo Studio","Focus Entertainment","2019-05-14","adventure",["stealth"],["PS4"],16,1,1,False,False,["story"]),
 ("Tetris Effect: Connected","Monstars / Resonair","Enhance","2020-11-10","puzzle",["family"],["PS4","PS5"],None,1,4,True,True,["co-op"]),
 ("The Witness","Thekla, Inc.","Thekla, Inc.","2016-01-26","puzzle",["indie"],["PS4"],None,1,1,False,False,["indie"]),
 ("Little Nightmares","Tarsier Studios","Bandai Namco Entertainment","2017-04-28","horror",["platformer","puzzle"],["PS4"],None,1,1,False,False,["short","story"]),
 ("The Pathless","Giant Squid","Annapurna Interactive","2020-11-12","adventure",["indie"],["PS4","PS5"],None,1,1,False,False,["indie","hidden-gem"]),
 ("EA Sports FC 24","EA Vancouver / EA Romania","Electronic Arts","2023-09-29","sports",["football"],["PS4","PS5"],3,1,22,True,True,[]),
 ("Sid Meier's Civilization VI","Firaxis Games","2K","2019-11-22","strategy",["simulation"],["PS4"],None,1,None,True,None,[]),
 ("Cities: Skylines - PlayStation 4 Edition","Colossal Order","Paradox Interactive","2017-08-15","simulation",["strategy"],["PS4"],None,1,1,False,False,[]),
 ("Farming Simulator 22","GIANTS Software","GIANTS Software","2021-11-22","simulation",["family"],["PS4","PS5"],None,1,None,True,None,[]),
 ("Need for Speed Heat","Ghost Games","Electronic Arts","2019-11-08","racing",["action"],["PS4"],None,1,None,True,None,[]),
]

def slug(t):
    s = re.sub(r"[^a-z0-9]+", "-", t.lower().replace("&", "and")).strip("-")
    return s

out = []
for (title, dev, pub, rel, genre, sub, plats, age, pmin, pmax, online, local, tags) in G:
    rec = {
        "id": slug(title), "title": title, "genre": genre, "subgenres": sub, "platforms": plats,
        "developer": dev, "publisher": pub, "releaseDate": rel, "region": "IL", "tier": "UNKNOWN",
        "status": "UNVERIFIED", "confidence": "low",
        "source": {"name": "Demo seed (general knowledge, not checked against PlayStation)", "evidence": "demo"},
        "onlineMultiplayer": online, "localMultiplayer": local, "tags": tags,
    }
    if age is not None:
        rec["ageMin"] = age
        rec["ageRating"] = f"PEGI {age}"
    if pmin is not None: rec["playersMin"] = pmin
    if pmax is not None: rec["playersMax"] = pmax
    out.append(rec)

ids = [r["id"] for r in out]
assert len(ids) == len(set(ids)), "duplicate ids"
path = os.path.join(os.path.dirname(__file__), "..", "tests", "fixtures", "demo-il.json")
os.makedirs(os.path.dirname(path), exist_ok=True)
doc = {
    "region": "IL",
    "dataMode": "demo",
    "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    "note": "DEMO DATA - not a verified PlayStation Plus Extra catalog.",
    "games": out,
}
with open(path, "w", encoding="utf-8") as f:
    json.dump(doc, f, ensure_ascii=False, indent=1)
print(f"wrote {len(out)} records -> {os.path.normpath(path)}")
