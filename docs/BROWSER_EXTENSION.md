# Companio tab connector

Optional. It lets Companio read and press controls on one tab you share in your own Chrome or Edge.

1. In Companio, open Settings, turn on **Connect my browser** and turn on Screen Awareness.
2. In the browser, open `chrome://extensions` or `edge://extensions`, turn on Developer mode, choose **Load unpacked** and pick the extension folder (the button in Settings opens it).
3. Open the page you want, click the extension, paste the pairing code and choose **Share this tab**.

Then type `inspect my tab`, or ask for a task with cloud AI set up.

Limits: at most 24 visible buttons, links and text fields; no page text; no sign-in or payment pages; the share ends when the tab moves to another site. It talks only to `127.0.0.1` on your PC, and both sides sign every message with the pairing code. It is not published in the Chrome or Edge stores.

## Chess sites

Companio does not play moves on Lichess or Chess.com. Lichess allows moves only through its own interface or its official Board and Bot APIs, not programmatic use of the website ([fair play](https://lichess.org/page/fair-play)).
