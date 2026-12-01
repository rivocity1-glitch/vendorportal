const fs = require("fs");
const zlib = require("zlib");
const readline = require("readline");

const file = "D:/RIVOCITY/bulks/openfoodfacts-products.jsonl.gz";

const input = fs.createReadStream(file).pipe(zlib.createGunzip());
const rl = readline.createInterface({ input });

let count = 0;

(async () => {
  for await (const line of rl) {
    let p;

    try {
      p = JSON.parse(line);
    } catch {
      continue;
    }

    const countries = [
      p.countries || "",
      ...(p.countries_tags || [])
    ].join(" ").toLowerCase();

    if (!countries.includes("india")) continue;

    const keys = Object.keys(p).filter(
      key => /image|photo|selected_images/i.test(key)
    );

    console.log(JSON.stringify({
      code: p.code,
      name: p.product_name,
      countries: p.countries,
      countries_tags: p.countries_tags,
      imageFields: Object.fromEntries(
        keys.map(key => [key, p[key]])
      )
    }, null, 2));

    count++;

    if (count >= 5) {
      rl.close();
      break;
    }
  }
})().catch(console.error);
