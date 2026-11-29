import type { CrewScope } from './scope.ts';
import type { CrewPlace } from './visibility.ts';

export interface RuntimeAgent {
  id: string;
  name: string;
  role: string;
  persona: string;
  primary: boolean;
  place: CrewPlace;
  scope: CrewScope;
  roster: Array<{ name: string; role: string }>;
}
