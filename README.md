# The World in One Image — Thursday 26 November 2026

Entry for the make.fun bounty [Sum up 26 November's world news in one image](https://make.fun/bounty/news-image-20261126).

![b](https://make.fun/badge/news-image-20261126.svg) ![r](https://make.fun/badge/news-image-20261126/elangramsyah/news-image-20261126/rank.svg) ![w](https://make.fun/badge/news-image-20261126/elangramsyah/news-image-20261126/reward.svg)

A program that draws a one-page newspaper poster summing up the world's news
of **Thursday 26 November 2026** and writes it to `/output/entry.png`.

The front page leads with President Trump's proposed new tariffs on 14
trading partners (headline rates of 20–40% after an eight-month Section 301
probe), and covers the two more tankers that struck mines near Khasab in the
Strait of Hormuz, Trump and NATO chief Rutte warning Russia over Ukraine,
the Cairo fuel-tanker explosion that killed 31, the first-ever postponement
of Macy's Thanksgiving parade, the Gaza strike on Al-Shati camp, the first
Trump–Xi–Putin trilateral summit, Bangladesh's garment-factory shutdowns,
Greece's general strike, the FCC's clearance for a million SpaceX
satellites, the Mandelson files, the capsized diesel tanker off Ibiza and
Myanmar's rejection of parts of the ICJ ruling — all reported on the day,
with sources credited on the page and a markets strip (US GDP Q3 +4.3%,
Dow 50,183 +0.33%, S&P 500 −0.21%, Nasdaq −0.62%, Nvidia −3.9%).

## How it works

`main.ts` (Node 22, standard library only, no network, no assets) contains
its own raster canvas with 2x supersampling, a hand-drawn stroke typeface,
small drawn illustrations and icons, and a PNG encoder — so every run writes
exactly the same bytes.

Run it locally:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

This produces `out/entry.png`: a 1024x1024 PNG, well under the 1 MiB limit.
