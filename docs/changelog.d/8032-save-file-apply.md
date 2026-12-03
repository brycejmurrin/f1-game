Fixed: RECOVER SLOT no longer refuses a whole recovery file over one damaged career; it names the skipped career and still restores the file's season (#7933).
New: SAVES & DATA › LOAD FILE reads any Apex 26 save file, shows what each part holds and what will be skipped, and applies only the parts you leave ticked (#7933).
New: SAVES & DATA › SAVE FILE writes one file with the parts you tick (settings, progress, garage, career saves); LOAD FILE reads it back (#7933).
Improved: every SAVES & DATA save button (settings, garage, career) now writes the same Apex 26 save file as SAVE FILE, holding just that part; LOAD SETTINGS FILE reviews it before applying, and every older file still loads (#7933).
