Fixed: A saved-game restore that loses storage access part-way now still applies the saves it already brought back, instead of leaving the session on older values (#7889).
Fixed: A save the browser's offline copy failed to write is kept and retried rather than dropped (#7889).
Fixed: SAVE RETRY no longer gets stuck on a value that can never be saved, and a save another tab overwrote before it could land is now logged (#7889).
