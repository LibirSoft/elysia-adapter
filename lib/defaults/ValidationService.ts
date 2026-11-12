import type { AsenaValidationService } from '@asenajs/asena/middleware';
import type { ValidationSchema } from '../types/ValidationSchema';

export abstract class ValidationService implements AsenaValidationService<ValidationSchema> {}
