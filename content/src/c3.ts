// Chapter III "Đêm thất tịch" — source. Not built yet: today this is the stub the chapter
// list opens (an intertitle back to the chapter list). Chapter 3 is authored here, with
// the helpers in ./lib.ts; `npm run content:build` writes content/chapters/c3.json.
import { stringTable, type ChapterSource } from "./lib.ts";

const { table } = stringTable();

const source: ChapterSource = {
  chapter: {
    id: "c3",
    scenes: {
      intro: {
        id: "intro",
        type: "intertitle",
        titleKey: "ch.c3.title",
        bodyKeys: ["ch.c3.sub", "stub.body"],
        continueScene: "@chapters",
      },
    },
  },
  strings: table,
};

export default source;
