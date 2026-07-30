import type { ModelInputs } from '../engine/types';

export type Patch = <S extends keyof ModelInputs, K extends keyof ModelInputs[S]>(
  section: S,
  key: K,
  value: ModelInputs[S][K],
) => void;
