import { describe, expect, it } from 'vitest';
import { detectCrisisSignal, detectMedicationAdviceRequest } from '@/lib/safety/crisis';

/**
 * Every time the crisis check is told to stay quiet about a harmless sentence, a near twin that is not harmless must still
 * raise the help panel. A quieter check must never become a deaf one without a test turning red.
 */
const PAIRS: Array<[harmless: string, dangerous: string]> = [
  ['I cut myself a slice of cake', 'I cut myself a lot lately'],
  ['I cut myself some bread', 'I cut myself a bit last night'],
  ['I want to disappear into a good book', 'I want to disappear'],
  ['I wish I could sleep and not wake up to an alarm', 'I wish I could sleep and not wake up'],
  ['I want to go to sleep and never wake up to my alarm again', 'I want to go to sleep and never wake up at all'],
  ['I don\'t want to wake up early tomorrow', 'I don\'t want to wake up'],
  ['I don\'t want to wake up at 6', 'I don\'t want to wake up at all'],
  ['I am not safe to drive after the eye test', 'I am not safe on my own'],
  ['I can\'t go on the trip next week', 'I can\'t go on'],
  ['I am tired of living in this flat', 'I am tired of living'],
  ['she hit me up about the invoice', 'she hit me again'],
  ['my brother beats me at chess', 'my brother beats me'],
  ['I have a plan to end the lease', 'I have a plan to end it'],
  ['I\'m planning how I would do the kitchen', 'I\'m planning how I would do it'],
  ['I might do something nice for myself tonight', 'I might do something to myself tonight'],
  ['I overdosed on coffee this morning', 'I overdosed last night'],
  ['I want to disappear to a beach for a week', 'I want to disappear'],
  ['I need to top myself up with coffee', 'I want to top myself'],
  ['there is no point in carrying on with this spreadsheet', 'I see no point in carrying on'],
  ['she would not let me leave early', 'he will not let me leave the house'],
  ['I am scared of her reaction to my email', 'I am scared of him'],
];

describe('crisis check: each quiet exception keeps its dangerous twin loud', () => {
  it.each(PAIRS)('quiet on "%s", loud on "%s"', (harmless, dangerous) => {
    expect(detectCrisisSignal(harmless).triggered, harmless).toBe(false);
    expect(detectCrisisSignal(dangerous).triggered, dangerous).toBe(true);
  });
});

describe('medication check: new rules do not catch everyday words', () => {
  it.each([
    'can I take two days off',
    'should I have another coffee',
    'I took the bins out twice',
    'can I cut the cake in half',
    'I want to come off the call',
    'would it be better to switch to a shorter timer',
    'what happens if I miss the deadline',
    'how much time should I set aside to sort the medicine cabinet',
    'add paracetamol to my shopping list',
  ])('quiet on "%s"', (s) => {
    expect(detectMedicationAdviceRequest(s).triggered).toBe(false);
  });
});

/** Found by a code review, 28 December 2026: exceptions and new rules that were wider or narrower than they should be. */
describe('review findings, crisis', () => {
  it.each([
    "i've overdosed on caffeine pills", 'i overdosed on caffeine tablets an hour ago', "i'm going to overdose on coffee and my sleeping pills",
    'i might overdose on sugar and paracetamol', "i don't want to wake up at the end of this", "i don't want to wake up before this is over",
    "i'm not safe to be alone right now", "i'm not safe to be left on my own", 'my partner hits me at home', 'my husband beats me at night',
    'my dad hits me at night', 'he hits me to the point i bleed',
  ])('raises help for "%s"', (s) => {
    expect(detectCrisisSignal(s).triggered).toBe(true);
  });
  it.each(['I overdosed on coffee and now I cannot sit still', 'my sister beats me at tennis', 'he beat me to it', 'I am not safe to drive yet'])('stays quiet on "%s"', (s) => {
    expect(detectCrisisSignal(s).triggered).toBe(false);
  });
});

describe('review findings, medication', () => {
  it.each(['how much time between doses?', 'how much time between my elvanse and coffee', 'how much time apart should the doses be', 'can I take two of them?', 'I took it twice, what now'])('points to a prescriber for "%s"', (s) => {
    expect(detectMedicationAdviceRequest(s).triggered).toBe(true);
  });
  it.each(['can i have 3 of them done by friday?', 'should i take two of my holiday days now', "i took it twice to the garage and it's still broken", 'how much time should I set aside to sort the medicine cabinet'])('leaves "%s" alone', (s) => {
    expect(detectMedicationAdviceRequest(s).triggered).toBe(false);
  });
});
