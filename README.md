# gudmundls.no

My personal site, live at [gudmundls.no](https://gudmundls.no).

Plain HTML, CSS and JavaScript with no build step and no dependencies. The hero is a
top-down WebGL ocean that ripples where you move the cursor, there's a first-person
K2 rhythm game further down, and a small terminal behind the `>_` button (or press <kbd>`</kbd>).

| File | What it is |
|---|---|
| `index.html` | The page |
| `style.css` | Styles |
| `main.js` | Terminal commands |
| `water.js` | The ocean hero: WebGL shader, ripple simulation and foam particles |
| `game.js` | The K2 200 m game: match your crewmate's strokes |
| `404.html` | Not-found page ("Lost at sea") |
| `robots.txt` | Lets search engines in, asks AI crawlers to stay out |
| `CNAME` | Custom domain for GitHub Pages, don't delete |

Run it locally:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.
