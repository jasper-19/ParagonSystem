const stop = new Set((
  "a an and are as at about by can did do does for from give has have how i in is it many me of on or " +
  "please tell that the this to was were what when where which who why will with you your latest recent " +
  "ano ang ba bakit ilan ilang kailan mga na ng noong para paano po sa saan sino tungkol at ay may"
).split(" "));
const aliases = new Map(Object.entries({
  enrolled: "enrollment", enrolment: "enrollment", enroll: "enrollment", enrollees: "enrollment",
  pagpapatala: "enrollment", nagpatala: "enrollment", nakatala: "enrollment",
  estudyante: "student", students: "student", palakasan: "sports",
  scholarships: "scholarship", announcements: "announcement", updates: "update",
}));

export function words(text: string) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/\bmag[-\u2010\u2011 ]aaral\b/g, "student")
    .replace(/\b(?:nag|naka)[- ]enroll\b/g, "enrollment")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function keywords(text: string) {
  return new Set(words(text).filter(word => !stop.has(word)).map(word => aliases.get(word) ?? word));
}
