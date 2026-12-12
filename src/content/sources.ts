// Every lesson cites where its coaching points come from. Only governing-body coaching
// manuals and peer-reviewed research are used. Page numbers refer to the PDF's own numbering.

export interface Source {
  short: string;
  title: string;
  by: string;
  year: number;
  kind: 'Coaching manual' | 'Peer-reviewed study' | 'Systematic review' | 'Consensus statement' | 'Review';
  url: string;
}

export const SOURCES = {
  eb: {
    short: 'England Boxing',
    title: 'Boxing Coaching Handbook, Part 1 (v8)',
    by: 'England Boxing — national governing body',
    year: 2022, kind: 'Coaching manual',
    url: 'https://www.englandboxing.org/wp-content/uploads/2022/03/EB_Boxing-Coaching-Handbook-Part-1_v8-002.pdf',
  },
  bc: {
    short: 'Boxing Canada',
    title: 'NCCP Apprentice Coach — Reference Material (v1.4)',
    by: 'Boxing Canada & Coaching Association of Canada',
    year: 2016, kind: 'Coaching manual',
    url: 'https://www.fqbo.qc.ca/modules/publications/Apprentice%20Coach%20Manual-%20June%2020,%202016.pdf',
  },
  dinu: {
    short: 'Dinu & Louis 2020',
    title: 'Biomechanical analysis of the cross, hook and uppercut in junior vs. elite boxers',
    by: 'Dinu D, Louis J — Frontiers in Sports and Active Living 2:598861',
    year: 2020, kind: 'Peer-reviewed study',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7739747',
  },
  perception: {
    short: 'Martínez de Quel & Bennett 2019',
    title: 'Perceptual-cognitive expertise in combat sports: a narrative review and model',
    by: 'Martínez de Quel Ó, Bennett SJ — RICYDE 15(58):323–338',
    year: 2019, kind: 'Review',
    url: 'https://researchonline.ljmu.ac.uk/id/eprint/10516/',
  },
  anticipation: {
    short: 'Zhang et al. 2022',
    title: 'A comparison of perceptual anticipation in combat sports between experts and non-experts: a systematic review and meta-analysis',
    by: 'Zhang Z, Piras A, Chen C, Kong B, Wang D — Frontiers in Psychology 13:961960',
    year: 2022, kind: 'Systematic review',
    url: 'https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2022.961960/full',
  },
  boxstim: {
    short: 'Ottoboni et al. 2015',
    title: 'What boxing-related stimuli reveal about response behaviour',
    by: 'Ottoboni G, Russo G, Tessari A — Journal of Sports Sciences 33(10):1019–1027',
    year: 2015, kind: 'Peer-reviewed study',
    url: 'https://pubmed.ncbi.nlm.nih.gov/25385452/',
  },
  chaabene: {
    short: 'Chaabène et al. 2015',
    title: 'Amateur boxing: physical and physiological attributes',
    by: 'Chaabène H, Tabben M, Mkaouer B, Franchini E, Negra Y, et al. — Sports Medicine 45(3):337–352',
    year: 2015, kind: 'Review',
    url: 'https://doi.org/10.1007/s40279-014-0274-7',
  },
  meeusen: {
    short: 'ECSS/ACSM 2013',
    title: 'Prevention, diagnosis and treatment of the overtraining syndrome',
    by: 'Meeusen R, Duclos M, Foster C, et al. — ECSS & ACSM, Med Sci Sports Exerc 45(1):186–205',
    year: 2013, kind: 'Consensus statement',
    url: 'https://pubmed.ncbi.nlm.nih.gov/23247672/',
  },
  sleep: {
    short: 'Walsh et al. 2021',
    title: 'Sleep and the athlete: narrative review and 2021 expert consensus recommendations',
    by: 'Walsh NP, Halson SL, Sargent C, et al. — British Journal of Sports Medicine',
    year: 2021, kind: 'Consensus statement',
    url: 'https://doi.org/10.1136/bjsports-2020-102025',
  },
  breathing: {
    short: 'Laborde et al. 2022',
    title: 'Effects of voluntary slow breathing on heart rate and heart rate variability: systematic review and meta-analysis',
    by: 'Laborde S, et al. — Neuroscience & Biobehavioral Reviews 138:104711',
    year: 2022, kind: 'Systematic review',
    url: 'https://eprints.bournemouth.ac.uk/38169/',
  },
  lefty: {
    short: 'Richardson & Gilman 2019',
    title: 'Left-handedness is associated with greater fighting success in humans',
    by: 'Richardson T, Gilman RT — Scientific Reports 9:15402',
    year: 2019, kind: 'Peer-reviewed study',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6817864',
  },
} satisfies Record<string, Source>;

export type SourceKey = keyof typeof SOURCES;
/** A citation: which source, and where in it. */
export interface Cite { s: SourceKey; at?: string }

export const cite = (s: SourceKey, at?: string): Cite => ({ s, at });
