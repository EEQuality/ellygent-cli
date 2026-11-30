// Shared with ellygent-cli/src/services/briefRules.ts. Keep these files identical.
// These rules deliberately abstain when they cannot add a checkable scenario.
const normalized = (value: string) => value.replace(/\s+/g, " ").trim();
const notSettled = /\b(?:TBD|to be decided|decision pending|unresolved)\b/i;
const stripPeriod = (text: string) => text.replace(/[.!?]+$/, "");
const lowerFirst = (text: string) => /^(?:The|A|An|It)\b/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;

function transition(text: string) {
  const raw = normalized(text);
  if (notSettled.test(raw)) return undefined;
  // Accept either order, plus active and passive completion clauses.
  const prefix = raw.match(/^(?:when|once|after)\s+([^,]{1,180}),\s*(.+)$/i);
  const suffix = prefix ? null : raw.match(/^(.+?)\s+(?:when|once|after)\s+(.+)$/i);
  if (!prefix && !suffix) return undefined;
  const condition = stripPeriod((prefix ? prefix[1] : suffix![2]).trim());
  const behavior = stripPeriod((prefix ? prefix[2] : suffix![1]).trim());
  // Reject compound sentences and unrelated conditions rather than invent a fixture.
  if (/[.!?;]/.test(condition) || /[.!?;]/.test(behavior)) return undefined;
  return { condition, behavior };
}

function exerciseProgression(condition: string, behavior: string) {
  if (!/^the (?:workout )?(?:app(?:lication)?|system) (?:shall|must) (?:automatically )?(?:advance|move|proceed|transition|continue)\b[^.;]{0,90}\b(?:next|following) exercise\b(?: in the workout)?$/i.test(behavior)) return undefined;
  if (/\b(?:only|except|unless|if|or|and|without|not|before|instead)\b/i.test(behavior)) return undefined;
  if (/^(?:a|the) user completes (?:(?:a|an|the) )?(?:current )?exercise(?: during (?:a|the) workout)?$/i.test(condition)) return "the current exercise";
  if (/^(?:(?:a|an|the) )?(?:current )?exercise (?:is|has been) complet(?:e|ed)(?: during (?:a|the) workout)?$/i.test(condition)) return "the current exercise";
  return undefined;
}

export function deriveAcceptanceExample(text: string): { text: string; completionSubject?: string } | undefined {
  const parsed = transition(text);
  if (!parsed) return undefined;
  const { condition, behavior } = parsed;
  const completionSubject = exerciseProgression(condition, behavior);
  if (completionSubject) {
    return {
      text: "Given Exercise A is active and Exercise B is next in the workout, when Exercise A is recorded as complete, then Exercise B becomes the active exercise.",
      completionSubject,
    };
  }

  if (/^(?:a|the) user replaces an exercise during an in-progress workout$/i.test(condition) &&
    /^the (?:workout )?app(?:lication)? (?:shall|must) continue the workout with the replacement exercise instead of the exercise it replaced$/i.test(behavior)) {
    return { text: "Given Exercise A is in an in-progress workout, when the user replaces it with Exercise B, then the workout continues with Exercise B instead of Exercise A." };
  }
  if (/^(?:a|the) user completes the last exercise of (?:a|the) workout$/i.test(condition) &&
    /^the (?:workout )?app(?:lication)? (?:shall|must) indicate that the workout is complete$/i.test(behavior)) {
    return {
      text: "Given only the final exercise remains incomplete, when it is recorded as complete, then the app indicates that the workout is complete.",
      completionSubject: "the final exercise",
    };
  }

  // Concretize a small, explicit interaction only when the actual states and
  // their relationship are supported. Never add generic “check the result”.
  const choosing = condition.match(/^(?:a|the) ([\w-]+(?: [\w-]+){0,3}) is selected$/i);
  const showing = behavior.match(/^(the (?:workout )?(?:app(?:lication)?|system)) (?:shall|must) (?:show|display|present) (.+)$/i);
  if (choosing && showing && !/\b(?:if|unless|except|only|otherwise|instead)\b/i.test(showing[2])) {
    return { text: `Given the ${choosing[1]} is available, when the user selects it, then ${lowerFirst(showing[1])} shows ${showing[2]}.` };
  }
  return undefined;
}

export function findCompletionDecision(text: string, evidence: string[] = []): string | undefined {
  const completion = deriveAcceptanceExample(text)?.completionSubject;
  if (!completion) return undefined;
  const settled = evidence.flatMap(value => normalized(value).split(/(?<=[.!?])\s+/)).some(sentence => {
    if (notSettled.test(sentence) || /[?]|\b(?:may|might|could|should|not|never|only if|suggested|for example)\b/i.test(sentence)) return false;
    const hasEvent = /\b(?:click|press|tap|select|mark|check|confirm)(?:s|ed|ing)?\b[^.!?]{0,75}\b(?:complete|done|final|last|checkbox|completion)\b|\b(?:final|last|all)\b[^.!?]{0,40}\b(?:is|are|has been|have been)\s+(?:recorded|checked|submitted|confirmed)\b/i;
    const tiesToEffect = /\b(?:advanc(?:e|es|ed)|mov(?:e|es|ed)|proceed(?:s|ed)?|transition(?:s|ed)?)\b[^.!?]{0,55}\bnext exercise\b|\bexercise\b[^.!?]{0,45}\b(?:is|are|counts as|becomes?)\s+(?:complete|completed|done)\b/i;
    if (completion === "the final exercise" && /\bnext exercise\b/i.test(sentence)) return false;
    return hasEvent.test(sentence) && tiesToEffect.test(sentence) && /\b(?:on|after|when|once|counts as)\b/i.test(sentence);
  });
  return settled ? undefined : "This requirement does not define what records exercise completion. Use the progression flow to review the trigger with the related requirements.";
}

export function escapeBriefMarkdown(value: string): string {
  return normalized(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[\\`*_\[\]#!|]/g, "\\$&");
}
