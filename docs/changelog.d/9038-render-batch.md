Fixed: On the opt-in WebGPU renderer, a first frame that cannot allocate its render targets now falls back to WebGL2 instead of leaving a black screen (#9038).
Fixed: On the opt-in WebGPU renderer, a GPU loss with session storage blocked now reloads into WebGL2 instead of freezing the race (#9038).
Fixed: SAVE SCREENSHOT and the photo studio on WebGPU no longer wait for ever when the frame readback fails (#9038).
