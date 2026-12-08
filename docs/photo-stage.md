# PhotoStage: capturing the in-game thumbnail

PhotoStage poses the hero frame of the art bible (section 8) inside the real game, so one of the
store thumbnails can be an honest in-game shot. It only opens in the TEST experience, only for the
experience's owner, only while the `photoStage` flag is on, and only when the player joins with the
launch data `{"photo": 1}`.

1. Publish the build to TEST (`scripts/publish-test.sh`).
2. Join the TEST experience with launch data, from a browser on the Windows client:
   `https://www.roblox.com/games/start?placeId=<TEST place id>&launchData=%7B%22photo%22%3A1%7D`
   (the place id is `HB_TEST_PLACE_ID` in `.envrc`). Whether this link passes the launch data
   through on every client is not yet confirmed; if it does not, the stage never opens and the game
   plays as usual.
3. Wait for the art to load. The server builds the stage west of every zone and stands your avatar
   on its mark; the client fixes the camera (40 degrees, horizon tilted 6 degrees), shows the beam
   from your emitter to the Strider's chest, raises your arm and hides the HUD and the Roblox menus.
   The output log prints `photo stage: camera fixed, HUD hidden`.
4. Set the Roblox window to a 16:9 size (1920x1080 if the screen allows), and take the screenshot
   (the Roblox screenshot key or the Windows Snipping Tool). The
   camera's field of view is vertical, so a narrower window cuts the sides off: the avatar, at the
   left edge, is the first thing lost.
5. Compose it with the same text layer as the Blender thumbnails:
   `python3 -I tools/py/thumbnail_compose.py --ingame <capture.png>` writes
   `art/renders/thumbnails/thumbnail_c.png` and checks the wordmark contrast. It does not need the
   Blender renders; when they are there it re-composes thumbnails A and B too. A capture smaller
   than 1280x720 is marked as a draft and fails, because it would be scaled up too far.
6. Leave the experience; the stage is removed when you leave. Upload the thumbnails by hand in
   Creator Hub.

The stage is built for one player and streamed only to them, so other testers in the same server
are not affected; they never see it unless they walk 1,500 studs west.
