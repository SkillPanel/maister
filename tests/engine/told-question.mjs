import { toRead } from '../../plugins/maister/skills/workflow-engine/scripts/lib/point-record.mjs';
import { askAbout } from '../../plugins/maister/skills/workflow-engine/scripts/lib/settled-points.mjs';

/** Each question the text `told` tells the session to ask, word for word: `[{question, id}]`. */
export const toldQuestions = told => [...told.matchAll(/ask the person "(.+)" under the id (\S+), with accept-risk among its options/g)].map(([, question, id]) => ({ question, id }));

/** The question that closes the recorded point `name` of `entries`. */
export const toldQuestion = (name, entries) => toldQuestions(askAbout(name, [toRead(entries)], 'draft').text)[0].question;
