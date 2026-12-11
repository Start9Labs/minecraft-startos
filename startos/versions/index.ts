import { VersionGraph } from '@start9labs/start-sdk'
import { current } from './current'
import { v_26_4_1 } from './v26.4_1'

export const versionGraph = VersionGraph.of({
  current,
  other: [v_26_4_1],
})
