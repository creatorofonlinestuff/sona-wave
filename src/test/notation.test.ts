import { describe, expect, it } from 'vitest';
import { generateArrangement } from '../lib/producer';
import {
  assignTab,
  buildNotationCard,
  renderStaffSvg,
  renderSwaraSvg,
  renderTabSvg,
  spellMidi,
  swaraToken,
  tabPositions,
} from '../lib/notation';

describe('notation models', () => {
  it('maps MIDI to Bhatkhande swara labels with octave dots', () => {
    expect(swaraToken(60, 60).text).toBe('S');
    expect(swaraToken(62, 60).text).toBe('R');
    expect(swaraToken(63, 60).text).toBe('g');
    expect(swaraToken(65, 60).text).toBe('m');
    expect(swaraToken(66, 60).text).toBe('M');
    expect(swaraToken(72, 60).text).toBe("S'");
    expect(swaraToken(59, 60).text).toBe('.N');
  });

  it('spells accidentals and staff positions', () => {
    const c = spellMidi(60);
    expect(c).toMatchObject({ letter: 'C', accidental: 0, octave: 4, diatonic: 28 });
    const cSharp = spellMidi(61);
    expect(cSharp.letter).toBe('C');
    expect(cSharp.accidental).toBe(1);
    const a = spellMidi(69);
    expect(a).toMatchObject({ letter: 'A', accidental: 0, diatonic: 33 });
  });

  it('finds playable frets on a 24-fret neck and prefers open strings', () => {
    const positions = tabPositions(64);
    expect(positions[0]).toEqual({ string: 5, fret: 0 });
    const tab = assignTab([{ step: 0, midi: 64, length: 1, velocity: 80, offset: 0 }]);
    expect(tab[0].fret).toBe(0);
    expect(tab[0].string).toBe(5);
    expect(assignTab([{ step: 0, midi: 64, length: 1, velocity: 80, offset: 0 }], [40], 24)[0].fret).toBe(24);
  });

  it('builds a printable card and SVG renderers from an arrangement', () => {
    const arrangement = generateArrangement('Yaman raga fusion', 3);
    const card = buildNotationCard(arrangement, { tuningLabel: '22-Shruti JI' });
    expect(card.title).toBe(arrangement.title);
    expect(card.matras.length).toBe(Math.max(arrangement.steps, 16) / 4);
    expect(card.staff.length).toBe(card.tokens.length);
    const swara = renderSwaraSvg(card);
    expect(swara).toContain('<svg');
    expect(swara).toContain('Bhatkhande');
    expect(swara.endsWith('</svg>')).toBe(true);
    expect(renderStaffSvg(card)).toContain('Treble clef');
    expect(renderTabSvg(card)).toContain('Tablature');
  });
});
