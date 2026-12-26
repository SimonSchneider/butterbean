// Tells what kind of dish something is, so that a week doesn't get three of
// the same. It goes by the title and tags, and by ingredients that give it away.
import { fold, readName } from "../names.ts";

// A dish can be of several kinds. The names are for "Already 2 stews". The
// words are Swedish and English, and are looked for inside of others too, as in
// "kycklingwok".
const kinds: [name: string, words: RegExp][] = [
  ["Asian dishes", /asiat|asian|kines|chinese|thai|japan|korea|vietnam|wok|stir.?fr|nudlar|nudel|noodle|ramen|teriyaki|sushi|dumpling|gyoza|kung pao|bibimbap|bulgogi|(?<!\p{L})pad (?:thai|kra)/u],
  ["Indian dishes", /indisk|indian|tikka|masala|korma|biryani|paneer|butter chicken|(?<!\p{L})dh?al(?!\p{L})/u],
  ["Mexican dishes", /mexi|tex.?mex|taco|burrito|enchilad|fajita|quesadill|nacho|chili con carne/u],
  ["Italian dishes", /italien|italian|risotto|pizza/u],
  ["stir-fries", /wok|stir.?fr/u],
  ["stews", /gryta|grytor|stew|curry(?!\p{L})|kalops|bourguignon|stroganoff|goulash|gulasch|coq au vin|tikka masala|korma|butter chicken|chili con carne/u],
  ["soups", /soppa|soppor|soup|ramen|bouillabaisse/u],
  ["pasta dishes", /(?<!curry)pasta|spagh?etti|lasagn|carbonara|bolognes|tagliatell|linguin|fettuc|rigatoni|penne(?!\p{L})|gnocchi|ravioli|tortellini|makaron|macaroni/u],
  ["chicken dishes", /kyckling|chicken|coq au vin/u],
  ["fish dishes", /fisk|fish|(?<!\p{L})lax|lax(?!\p{L})|salmon|torsk|kolja|tuna(?!\p{L})|räk|shrimp|prawn|musslor|mussels|skaldjur|seafood|bouillabaisse/u],
];

// One of them is in many dishes, such as soy sauce in gravy, but hardly two.
const asian = new Set(
  ["soja", "ingefära", "kokosmjölk", "coconut cream", "kokosgrädde", "fisksås", "fish sauce", "sesamolja", "sesame oil", "sambal oelek", "risvinäger", "rice vinegar", "ostronsås",
    "oyster sauce", "hoisinsås", "hoisin sauce", "miso", "gochujang", "sriracha", "nudlar", "äggnudlar", "risnudlar", "noodles", "rice noodles", "röd currypasta", "grön currypasta",
    "red curry paste", "green curry paste", "citrongräs", "lemongrass", "pak choi", "japansk soja", "ljus soja", "kinesisk soja"].map((name) => readName(name).food),
);

/** What kinds of dish it is, if any that this knows. */
export function kindsOf(title: string, tags: string[] = [], ingredients: string[] = []): string[] {
  const text = fold([title, ...tags].join("\n"));
  const out = kinds.filter(([, words]) => words.test(text)).map(([name]) => name);
  if (!out.includes("Asian dishes") && new Set(ingredients.map((i) => readName(i).food).filter((f) => asian.has(f))).size >= 2) out.unshift("Asian dishes");
  return out;
}
