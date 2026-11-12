import { runConformance } from '@asenajs/adapter-conformance';
import { descriptor } from './conformance.adapter';

runConformance({ ...descriptor, packageRoot: import.meta.dir });
