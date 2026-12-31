/* Drawings for dishes and sections that have no photo (Noor, Dec 31: less text, more pictures). A drawing shows the kind of
   food and is never another dish's photo. The kind comes from the words of the dish, then of its section. */
"use strict";
(() => {
  const c = (x, y, r, f) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}"/>`, e = (x, y, a, b, t, f) => `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" transform="rotate(${t} ${x} ${y})" fill="${f}"/>`;
  const r = (x, y, w, h, q, f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${q}" fill="${f}"/>`, p = (d, f) => `<path d="${d}" fill="${f}"/>`, l = (d, f, w) => `<path d="${d}" fill="none" stroke="${f}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const crust = "#d99a4e", red = "#c23b25", sauce = "#c8402a", cheese = "#f6cf6b", leaf = "#5d8a3c", cream = "#fbeec9", bowlSide = "#8fa6b2", bowlTop = "#c4d2da";
  const pie = (top) => c(32, 32, 27, crust) + c(32, 32, 23, sauce) + c(32, 32, 21.5, top), bowl = (fill, on) => e(32, 30, 25, 10, 0, bowlTop) + p("M7 30h50c0 14-11 22-25 22S7 44 7 30z", bowlSide) + e(32, 30, 21.5, 7.6, 0, fill) + on;
  const plate = c(32, 32, 27, bowlTop) + c(32, 32, 20, "#eef3f5"), glass = (f) => p("M19 14h26l-3.4 38a4 4 0 0 1-4 3.6H26.400a4 4 0 0 1-4-3.600z", "#dbe7ec") + p("M20.800 24h22.400l-2.500 27.500a3 3 0 0 1-3 2.700H26.300a3 3 0 0 1-3-2.700z", f);
  const ART = {
    pizza: pie(cheese) + c(24, 24, 4.2, red) + c(40, 25, 4.2, red) + c(29, 41, 4.2, red) + c(43, 39, 3.8, red) + e(33, 18, 2.8, 1.5, 20, leaf) + e(19, 34, 2.8, 1.500, -40, leaf) + e(36, 33, 2.800, 1.500, 50, leaf),
    white: c(32, 32, 27, crust) + c(32, 32, 22, cream) + c(24, 26, 5, "#fff") + c(41, 28, 5.500, "#fff") + c(31, 42, 5, "#fff") + e(33, 20, 3.600, 2, 30, leaf) + e(20, 37, 3.600, 2, -30, leaf) + e(43, 41, 3.600, 2, 0, leaf),
    green: pie("#f1c25a") + e(23, 24, 5, 2.800, 35, "#4f8a3a") + e(42, 23, 5, 2.800, -25, "#4f8a3a") + e(27, 43, 5, 2.800, -20, "#4f8a3a") + e(44, 40, 5, 2.800, 50, "#4f8a3a") + c(33, 32, 3.600, "#d5472f") + c(19, 35, 2.600, "#d5472f"),
    half: pie(cheese) + p("M32 10.500a21.500 21.500 0 0 1 0 43z", cream) + c(23, 24, 4, red) + c(21, 38, 4, red) + e(42, 24, 3.600, 2, 30, leaf) + e(43, 40, 3.600, 2, -30, leaf) + c(39, 32, 3.600, "#fff") + l("M32 7v50", "#fff", 2),
    square: r(6, 11, 52, 42, 8, "#a9642b") + r(10.500, 15.500, 43, 33, 5, "#f2c55f") + c(21, 25, 4.200, red) + c(43, 25, 4.200, red) + c(21, 40, 4.200, red) + c(43, 40, 4.200, red) + l("M32 15.500v33M10.500 32h43", "#fff", 1.600),
    fingers: [11, 27, 43].map((y) => r(6, y, 52, 11, 5.500, crust) + r(10, y + 2, 44, 5.500, 2.700, "#f8e2a0") + c(20, y + 4.500, 1.500, leaf) + c(33, y + 5, 1.500, leaf) + c(45, y + 4.200, 1.500, leaf)).join(""),
    salad: c(20, 26, 9, "#6fa548") + c(32, 20, 10, "#7fb554") + c(44, 26, 9, "#6fa548") + c(27, 27, 4.600, "#d5472f") + c(39, 24, 4, "#f6e3a8") + p("M7 30h50c0 14-11 22-25 22S7 44 7 30z", bowlSide),
    hero: p("M7 30c0-10 11-14 25-14s25 4 25 14z", crust) + r(6, 30, 52, 5.500, 2.700, "#6fa548") + r(8, 35.500, 48, 5, 2.500, sauce) + p("M7 40.500h50v2a7.500 7.500 0 0 1-7.500 7.500h-35A7.500 7.500 0 0 1 7 42.500z", "#c98a42"),
    burger: p("M10 28c0-10 10-15 22-15s22 5 22 15z", crust) + c(24, 20, 1.200, cream) + c(33, 17.500, 1.200, cream) + c(41, 21, 1.200, cream) + r(8, 28, 48, 4.500, 2.200, "#6fa548") + r(9, 32.500, 46, 3.500, 1.700, cheese) + r(9, 36, 46, 7, 3.500, "#7a4526") + p("M10 43h44v1.500a7 7 0 0 1-7 7H17a7 7 0 0 1-7-7z", crust),
    pasta: bowl("#f3cf7a", l("M16 29c4-6 9 5 14-1s9 4 14-2", "#fae3a4", 2.400) + l("M19 33c5-5 9 4 14-1s8 3 12-1", "#fae3a4", 2.400) + c(26, 26, 4.600, "#9c4a2a") + c(37, 27, 4.600, "#9c4a2a") + e(32, 32, 3, 1.700, 20, leaf)),
    curry: bowl("#e08a2e", c(24, 29, 4, "#b85c1c") + c(33, 27, 4.300, "#b85c1c") + c(41, 31, 3.800, "#b85c1c") + l("M20 33c6 3 12-2 18 1", "#fbe3bd", 1.800) + e(30, 33, 2.600, 1.400, 20, leaf) + e(38, 26, 2.600, 1.400, -30, leaf)),
    greens: bowl("#56803a", r(21, 26, 7, 5, 1.300, "#fff6e2") + r(31, 28, 7, 5, 1.300, "#fff6e2") + r(38, 25, 6, 4.500, 1.300, "#fff6e2")),
    beans: bowl("#c9772f", [[21, 29], [27, 26], [33, 30], [39, 27], [44, 31], [27, 33]].map(([x, y]) => c(x, y, 3, "#f0cf94")).join("") + e(36, 33, 2.600, 1.400, 20, leaf)),
    rice: bowl("#fdf8ea", p("M13 29c3-10 12-15 19-15s16 5 19 15z", "#fdf8ea") + l("M24 23l3-2M33 19l3 1M39 25l3-1M29 27l3-1", "#dccfae", 1.800) + c(37, 22, 1.700, "#e08a2e") + e(26, 25, 2.400, 1.300, -20, leaf)),
    biryani: bowl("#e9b44c", p("M13 29c3-10 12-15 19-15s16 5 19 15z", "#efc05c") + l("M22 25l3-2M34 18l3 1M41 26l3-1M29 28l3-1", "#fff1cd", 1.800) + p("M27 23c0-4 4-6 7-5s6 4 4 7-11 3-11-2z", "#a9562a") + e(23, 22, 2.400, 1.300, -20, leaf) + e(40, 21, 2.400, 1.300, 30, leaf)),
    naan: p("M14 40C6 30 15 13 30 11s26 8 25 21-13 21-24 21-13-8-17-13z", "#eac27f") + c(26, 24, 3.400, "#c98f45") + c(40, 27, 3, "#c98f45") + c(31, 38, 3.600, "#c98f45") + c(43, 39, 2.400, "#c98f45") + e(34, 19, 2.400, 1.300, 20, leaf) + e(22, 34, 2.400, 1.300, -30, leaf),
    fries: [18, 24, 30, 36, 42].map((x, i) => r(x, [16, 11, 15, 10, 15][i], 5, 28, 1.500, i % 2 ? "#f2c14e" : "#f7d274")).join("") + p("M13 29c8 5 30 5 38 0l-4 23a4 4 0 0 1-4 3.400H21a4 4 0 0 1-4-3.400z", sauce),
    chicken: p("M16 25c0-9 9-15 19-13s17 11 13 20-14 13-22 9-10-9-10-16z", "#bd6a2c") + p("M22 24c2-6 8-8 13-7", "none") + l("M22 25c1-5 6-8 11-8", "#dd9552", 3) + l("M20 41l-7 8", "#f3e4cb", 6) + c(10.500, 48, 3.600, "#f3e4cb") + c(14, 52.500, 3.600, "#f3e4cb"),
    sea: plate + p("M14 32c6-9 20-12 30-4l7-5v18l-7-5c-10 8-24 5-30-4z", "#e58f6b") + c(22, 30, 1.800, "#3b2a22") + l("M31 26c3 4 3 8 0 12M38 27c2 3 2 7 0 10", "#f7c3a9", 1.800),
    soup: bowl("#d9602f", l("M22 30c4-3 8 3 12 0s6 1 9-1", "#fbe3bd", 2) + e(30, 33, 2.600, 1.400, 20, leaf)) + l("M24 14c-2-3 2-4 0-7M33 13c-2-3 2-4 0-7M41 14c-2-3 2-4 0-7", bowlTop, 2),
    snack: plate + p("M14 38l13-20 11 20z", "#d99a4e") + p("M28 42l11-19 12 19z", "#c98438") + l("M20 34l7-10M35 38l5-9", "#efc684", 1.800) + c(20, 44, 5, "#7da04d"),
    dip: e(32, 26, 20, 8.500, 0, bowlTop) + p("M12 26h40c0 14-8 22-20 22s-20-8-20-22z", bowlSide) + e(32, 26, 16.500, 6, 0, "#fbf7ee") + l("M24 26c4-3 9 3 15 0", "#dfe7d2", 2) + e(34, 24, 2.800, 1.500, 20, leaf),
    cake: p("M9 29 44 13c8 2 12 9 12 16z", "#fff3df") + r(9, 29, 47, 7, 0, "#b97a45") + r(9, 36, 47, 4.500, 0, "#fff3df") + r(9, 40.500, 47, 9, 1.500, "#b97a45") + c(42, 16, 4.600, red),
    ice: p("M20 32h24L32 58z", crust) + l("M25 34l10 15M39 34L29 49", "#b97a35", 1.500) + c(24, 25, 9, "#f4b7bf") + c(40, 25, 9, "#fff0d2") + c(32, 17, 9, "#9a5b36") + c(32, 7.500, 2.600, red),
    pop: r(20, 12, 24, 44, 5, red) + r(20, 12, 24, 4.500, 2, "#cfd6da") + r(20, 51, 24, 5, 2, "#cfd6da") + p("M20 28c8 6 16-6 24 0v9c-8-6-16 6-24 0z", "#fff"),
    drink: glass("#f2a33a") + l("M35 22 40 6l6-1", "#d5472f", 2.600) + c(28, 32, 2.600, "#ffd48a") + c(35, 40, 2.600, "#ffd48a"),
    coffee: p("M13 22h32v17a12 12 0 0 1-12 12h-8a12 12 0 0 1-12-12z", bowlSide) + l("M45 27h4a6 6 0 0 1 0 12h-4", bowlSide, 4) + e(29, 22, 16, 4.500, 0, bowlTop) + e(29, 22, 13, 3, 0, "#6b3f22") + l("M24 14c-2-3 2-4 0-7M33 14c-2-3 2-4 0-7", bowlTop, 2),
    beer: p("M16 18h26v34a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z", "#eda92d") + l("M42 25h5a4 4 0 0 1 4 4v10a5 5 0 0 1-5 5h-4", bowlTop, 4) + c(20, 16, 6, "#fff8e8") + c(29, 13, 7, "#fff8e8") + c(38, 16, 6, "#fff8e8") + l("M24 28v18M33 28v18", "#f8cf7b", 2.400),
    deal: p("M12 24h40l4 32H8z", red) + l("M23 28v-8a9 9 0 0 1 18 0v8", "#7e2415", 3) + p("M32 34l3 6 6.600.900-4.800 4.600 1.200 6.500-6-3.100-6 3.100 1.200-6.500-4.800-4.600L29 40z", cheese),
    dumpling: plate + [[23, 27], [41, 27], [32, 40]].map(([x, y]) => p(`M${x - 9} ${y + 4}c0-8 4-11 9-11s9 3 9 11c-3 3-15 3-18 0z`, "#f6e6c8") + l(`M${x - 4} ${y - 5}l1.500 4M${x} ${y - 6.500}v4M${x + 4} ${y - 5}l-1.500 4`, "#cfae78", 1.500)).join(""),
    roll: plate + `<g transform="rotate(-28 32 32)">${r(13, 19, 38, 9, 4.500, "#d08c3f")}${r(13, 31, 38, 9, 4.500, "#dc9a4b")}${c(17.500, 23.500, 3, "#8fae57")}${c(17.500, 35.500, 3, "#8fae57")}${l("M26 21.500h18M26 33.500h18", "#edbf7e", 1.600)}</g>`,
    noodle: p("M14 27h36l-5 27a3 3 0 0 1-3 2.500H22a3 3 0 0 1-3-2.500z", red) + r(24, 36, 16, 10, 5, "#f7e3b4") + l("M20 26c0-7 6-9 8-4s6-6 9-2 6-1 7 6", "#e9b44c", 3) + l("M25 27c1-5 4-3 6-1s5-3 8 1", "#f3cf7a", 3) + l("M36 22 50 5M41 23 56 9", "#8a5a34", 2.200),
    stirfry: p("M8 30h48c-1 13-11 20-24 20S9 43 8 30z", "#3f484e") + e(32, 30, 24, 8, 0, "#59646b") + c(22, 28, 4.500, "#a9562a") + c(33, 26, 4.500, "#a9562a") + c(42, 30, 4.200, "#a9562a") + e(27, 32, 4, 2, 20, "#5fa24a") + e(38, 25, 4, 2, -25, "#d5472f") + e(35, 33, 4, 2, 10, "#f0b43c") + l("M56 31l6-3", "#3f484e", 4),
    bao: [[22, 38, 13], [43, 38, 13], [32.500, 25, 13]].map(([x, y, q]) => c(x, y, q, "#c9b48a") + c(x, y, q - 1.300, "#fdf3dc") + l(`M${x} ${y - 9}c-1 3-4 5-6 5M${x} ${y - 9}c1 3 4 5 6 5M${x} ${y - 9}v6`, "#b99c68", 1.700)).join("") + r(7, 49, 50, 6, 3, "#c99a5b"),
    sushi: r(6, 45, 52, 5, 2.500, "#a9713f") + [[18, 33], [46, 33]].map(([x, y]) => c(x, y, 11.500, "#26332c") + c(x, y, 9, "#fffdf6") + c(x, y, 4, "#ee8a5c")).join("") + r(25.500, 32, 13, 12, 5, "#fffdf6") + p("M24 31c3-5 13-5 16 0v4c-4-2-12-2-16 0z", "#f08d63"),
    taco: p("M7 45C7 27 19 15 33 15s24 12 24 30z", "#eab54c") + p("M12 44c1-14 10-24 21-24s20 10 20 24z", "#7a4526") + [[18, 29, "#6fa548"], [25, 22, "#d5472f"], [34, 19, "#6fa548"], [43, 23, "#f6cf6b"], [50, 31, "#6fa548"]].map(([x, y, f]) => c(x, y, 5, f)).join("") + p("M7 49C9 32 20 23 32 23s22 9 25 26z", "#f5cb70") + c(24, 38, 1.300, "#d69a35") + c(36, 34, 1.300, "#d69a35") + c(43, 42, 1.300, "#d69a35"),
    skewer: l("M8 54 56 10", "#a9713f", 2.400) + [[18, 45, "#b5642b"], [26, 37.500, "#5fa24a"], [33, 31, "#b5642b"], [40, 24.500, "#d5472f"], [47, 18, "#b5642b"]].map(([x, y, f]) => `<rect x="${x - 5.500}" y="${y - 5.500}" width="11" height="11" rx="3" transform="rotate(-42 ${x} ${y})" fill="${f}"/>`).join(""),
    egg: e(30, 34, 25.500, 20.500, -8, "#dccfae") + e(30, 34, 24, 19, -8, "#fffdf6") + c(31, 32, 9.500, "#f3a93a") + c(28, 29, 2.500, "#fbd28a"),
    pancake: e(32, 47, 25, 6, 0, bowlTop) + [42, 36, 30, 24].map((y) => r(12, y, 40, 7, 3.500, "#c98438") + r(12, y, 40, 4, 2, "#f0c883")).join("") + r(27, 19, 10, 6, 1.500, "#fbe48f"),
    cover: e(32, 47, 26, 5, 0, bowlTop) + p("M10 45c0-14 9-23 22-23s22 9 22 23z", bowlSide) + c(32, 19, 3.400, bowlSide) + l("M18 40c1-6 5-10 10-11", "#dbe6eb", 2.600),
    plate: plate + p("M20 34c2-8 9-11 15-9s10 7 7 12-22 6-22-3z", "#b9672f") + c(40, 42, 3.600, "#6fa548") + c(34, 45, 3.600, "#7fb554") + c(24, 43, 2.800, "#d5472f"),
  };
  /* The first rule that fits wins, so exact dishes come before general words. */
  const RULES = [
    ["half", /half (and|&|n) half|two halves/], ["fingers", /garlic (fingers|bread)|cheesy bread|bread ?sticks|pickle fingers|mozza(rella)? sticks/], ["square", /detroit|deep dish|sicilian/],
    ["green", /(vegan|veggie|vegetarian|garden|mediterranean|greek).*pizza|pizza.*(vegan|veggie|vegetarian|garden)/], ["white", /(white|bianca|alfredo).*pizza|pizza.*(white|bianca|alfredo)/],
    ["soup", /\bsoups?\b/], ["dumpling", /dumpling|potsticker|pot sticker|wonton|won ton|gyoza|momo|siu mai|shumai|dim sum|har gow|pierog/], ["roll", /spring roll|egg roll|summer roll|imperial roll|lumpia|taquito/], ["sushi", /sushi|sashimi|maki|nigiri|california roll|tempura roll|\brolls\b/], ["bao", /\bbao\b|\bbuns?\b|baozi|mantou/],
    ["snack", /sprout|samosa|pakora|bhaji|papad|nacho|cauliflower|tater/], ["sea", /fish (and|&|n) chips/], ["burger", /burger|big mac/], ["fries", /fries|poutine|\bchips\b|wedges|onion rings/], ["taco", /taco|fajita|enchilada|tostada/],
    ["hero", /\bheros?\b|\bsubs?\b|sandwich|panini|donair|shawarma|\bwraps?\b|kebab roll|kathi|gyro|burrito|quesadilla|\bbagel|banh mi|hot dog|falafel/], ["skewer", /kebab|kabob|skewer|satay|souvlaki|yakitori/],
    ["biryani", /biryani|pulao|pilaf|fried rice|jollof/], ["naan", /naan|roti|paratha|kulcha|chapati|flatbread|pita|^breads?\b/], ["greens", /palak|saag|spinach|spanakopita|bok choy/], ["beans", /chana|chole|\bdal\b|daal|rajma|lentil|chickpea|\bbeans?\b/],
    ["noodle", /noodle|chow mein|lo mein|chow fun|pad thai|vermicelli|udon|japchae|mei fun|singapore/], ["pasta", /pasta|spaghetti|lasagn|ravioli|gnocchi|cavatelli|rigatoni|penne|fettuc|linguin|carbonara|puttanesca|alla vodka|mac (and|&|n) cheese/],
    ["soup", /soup|chowder|broth|\bpho\b|ramen|laksa/], ["dip", /raita|yogurt|chutney|hummus|tzatziki|\bdips?\b|\bsauces?$|slaw|guacamole/],
    ["ice", /ice ?cream|gelato|sundae|kulfi|sorbet/], ["pancake", /pancake|waffle|crepe|french toast/], ["cake", /cake|tiramisu|cannoli|dessert|sweets?$|brownie|cookie|\bpie\b|pudding|gulab|jamun|baklava|pastry|donut|churro|mochi/], ["egg", /\beggs?\b|omelet|benedict|breakfast|brunch/],
    ["pop", /\bpop\b|\bsoda\b|\bcoke\b|\bcola\b|pepsi|sprite|canada dry|ginger ale|\bcans?\b/], ["coffee", /coffee|latte|espresso|cappuccino|\bteas?\b|chai|hot chocolate/], ["beer", /\bbeers?\b|\bale\b|lager|cider|draft|draught/], ["drink", /\blassi|juice|drink|beverage|lemonade|smoothie|\bwater\b|cocktail|\bwines?\b|bubble tea|shake/],
    ["stirfry", /stir.?fr|kung pao|kung po|szechuan|sichuan|hunan|general tso|sweet (and|&|n) sour|chop suey|black bean sauce|oyster sauce|teriyaki|bulgogi|mongolian|manchurian|sizzling|cashew|orange (chicken|beef)|sesame (chicken|beef)|lemon chicken|(chicken|beef|pork|shrimp) (with|and|&) broccoli|egg foo/],
    ["curry", /curry|curries|masala|tikka|korma|vindaloo|rogan|makhani|butter chicken|kadai|karahi|jalfrezi|paneer|stew|tagine/],
    ["deal", /\bdeals?\b|\bcombos?\b|feast|special offer|bundle|family pack|lunch special|dinner for|meal for/], ["salad", /salad|caesar|tabbouleh/], ["sea", /fish|salmon|shrimp|prawn|haddock|calamari|scallop|lobster|crab|seafood|mussel|tuna|squid/],
    ["chicken", /chicken|\bwings?\b|drumstick|nugget|tenders?\b|turkey|duck/], ["rice", /\brice\b|basmati|congee/], ["pizza", /pizza|margherita|pepperoni/], ["snack", /appeti[sz]er|starter|snack|\bsides?\b/], ["plate", /steak|beef|lamb|pork|\bribs?\b|schnitzel|parm\b|meatball|tofu/],
  ];
  const kindOf = (text) => { const t = String(text || "").toLowerCase(), hit = RULES.find(([, re]) => re.test(t)); return hit ? hit[0] : ""; };
  const PIES = ["pizza", "white", "green", "half", "fingers"], LOOSE = ["", "deal", "chicken", "plate", "snack", "beans", "greens"];
  /* In a section that is all one food (pizza, subs, soups), a plain name takes the section's drawing. No match at all is "cover". */
  window.foodKind = (name, section, desc) => {
    const s = kindOf(section), own = kindOf(name);
    if (s === "square") return s;
    if (/pizza/i.test(section || "")) { const k = kindOf(name + " pizza"); return !PIES.includes(k) ? "pizza" : k === "pizza" && /white sauce|cream sauce/i.test(desc || "") ? "white" : k; }
    if (["hero", "taco", "burger", "noodle", "soup", "dumpling", "sushi", "curry", "stirfry", "pasta"].includes(s) && LOOSE.includes(own)) return s;
    return own || (s && s !== "snack" ? s : kindOf(desc)) || "cover";
  };
  window.foodArt = (kind) => `<svg class="food-art" viewBox="0 0 64 64" aria-hidden="true">${ART[kind] || ART.cover}</svg>`;
  window.FOOD_KINDS = Object.keys(ART);
})();
