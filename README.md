# rip-it

a small userscript that adds a download button to videos, images and gifs on x (twitter), reddit, tiktok, instagram, facebook and youtube.

hover a video or picture, click the button, pick an option.

## how it works

- **x, tiktok, instagram, facebook:** reads the video file link straight from the page and downloads it from the site's own cdn. nothing is sent to a third-party server by the script.
- **reddit:** hover a video or picture in a post. reddit keeps video and sound in two separate files, so you get a "video (no sound)" row and an "audio only" row (saved as .m4a). for one file with both, use the cobalt.tools row (or your own cobalt server). reddit gifs download as mp4, galleries list each image (up to 12), and crossposts follow the original post. the script reads the post's own json from reddit.com (the site you're on) and checks the sound file with a request to v.redd.it; nothing else is contacted.
- **tiktok:** hover a video, in the feed or on its own page. the script works out which video you're on (on the feed, from the video id that tiktok puts in the player's element id, since the address bar doesn't change while you scroll), looks for that video in the feed's own data, then loads its page from tiktok.com (the site you're on), and as a last resort opens that page in a hidden, script-disabled frame, and reads its data. you get a best-quality row plus the "play" and "download" links tiktok lists; try another if one fails. if it can't find a file, the panel says why, and offers a "copy debug info" row: it copies the page address and the page's layout (no cookies or logins) so a broken site can be fixed.
- **images and gifs:** pictures get a button too. on x it offers the original-size file and a large version; elsewhere it grabs the largest version the page has. real .gif files are saved as .gif. x "gifs" are really short mp4 videos, so they download as mp4. nothing is converted.
- **x videos as gif:** the x panel has a "gif (converted in your browser)" row. it fetches the mp4 and turns it into a gif locally with a small built-in encoder (no server, no library). limits: clips up to 15 seconds, 480px on the long side, 10 frames per second, always even width and height, a fixed 252-colour palette with dithering, so it looks rougher than the video and files can be a few mb. note: some phones, galleries and chat apps (whatsapp especially) may not play these gifs; if so, send the mp4 instead, or use the row just above cobalt.tools, "gif via ezgif.com (third party)": it copies the video link and opens [ezgif.com](https://ezgif.com/video-to-gif), where you paste it into "or enter direct video url" and convert. ezgif sees that link, so only use it for videos you don't mind sharing the link of.
- **youtube and audio-only:** a "cobalt.tools" row copies the page link and opens the official [cobalt.tools](https://cobalt.tools/) site. paste it there and download.
- **optional:** if you run your own [cobalt](https://github.com/imputnet/cobalt) server, set `COBALT_URL` near the top of the script (and update the two `@connect` lines in the header) to get one-click youtube and mp3 downloads through your own server.

## theme

click the palette icon at the top right of the panel to change the accent color and the background color. type a hex code (like `#ff5a5f`, or the short form `f00`) or use the color picker. text and button colors adjust automatically so they stay readable. your choice is saved in your userscript manager, and "reset" brings back the defaults.

## install

1. install a userscript manager such as tampermonkey or violentmonkey.
2. create a new script and paste in `rip-it.user.js`.

## safety

- the script talks to no third-party servers by itself. the "cobalt.tools" and "gif via ezgif.com" rows are manual: they copy a link and open that site only when you click, and that site then sees the link you paste. no api keys, no ads, no tracking.
- only downloads https files from a short list of video cdn hosts (plus your own cobalt server if you set one).
- the only other request is to x's own embed api, to find its mp4 links.
- the interface is built without `innerHTML`.
- the only permissions asked for are downloading, making requests, and saving your theme colors (`GM_getValue` / `GM_setValue`).
- no `@updateURL` or `@downloadURL`, so it never updates itself. read the code before you update by hand.

## limits

- direct downloads only work when the page exposes a plain video file. sites change their code often, so a site may stop working. when that happens the panel says so and the cobalt.tools row is the fallback.
- the button only shows on pictures at least 200px wide, so avatars, icons and emoji are skipped.
- reddit: built for the new reddit layout (the `shreddit` pages). old.reddit is handled on a best-effort basis. reddit's data format and sound file names have changed before and may again.
- tested against mocked pages only, not the live sites.
- downloading from these sites may break their terms of service, and downloading copyrighted content may be illegal where you live. use it responsibly.

## credit and license

based on the mit-licensed "all-in-one video downloader" userscript by classccai, heavily rewritten and reduced. released under the mit license.
