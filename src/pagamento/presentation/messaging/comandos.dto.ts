import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import type {
  CobrarPayload,
  EstornarPagamentoPayload,
} from '../../../contracts/mensagens';

export {
  validarPayload,
  type ResultadoValidacao,
} from '../../../orcamento/presentation/messaging/comandos.dto';

export class CobrarDto implements CobrarPayload {
  @IsString()
  @IsNotEmpty()
  osId!: string;

  @IsString()
  @IsNotEmpty()
  orcamentoId!: string;
}

export class EstornarPagamentoDto implements EstornarPagamentoPayload {
  @IsString()
  @IsNotEmpty()
  osId!: string;

  @IsOptional()
  @IsString()
  motivo?: string;
}

function campo(payload: unknown, nome: string): string | null {
  const valor = (payload as Record<string, unknown> | null)?.[nome];
  return typeof valor === 'string' && valor.length > 0 ? valor : null;
}

// Identifica OS e orçamento na resposta de falha, mesmo com payload inválido.
export function identificadoresDe(payload: unknown) {
  return {
    osId: campo(payload, 'osId'),
    orcamentoId: campo(payload, 'orcamentoId'),
  };
}
