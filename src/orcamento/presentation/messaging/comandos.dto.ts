import { plainToInstance, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  validateSync,
  type ValidationError,
} from 'class-validator';
import type {
  CancelarOrcamentoPayload,
  GerarOrcamentoPayload,
  ItemPayload,
  TipoItem,
} from '../../../contracts/mensagens';

// Classes de validação dos payloads dos comandos. Implementam os tipos de
// src/contracts, que continuam sendo a fonte do formato.

// Limite do INTEGER do Postgres (colunas de quantidade e preço).
const MAX_INT32 = 2_147_483_647;

export class ItemDto implements ItemPayload {
  @IsIn(['SERVICO', 'PECA'])
  tipo!: TipoItem;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  referenciaId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  descricao!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_INT32)
  quantidade!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_INT32)
  precoUnitarioCentavos!: number;
}

export class ClienteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  nome!: string;

  @IsEmail()
  @MaxLength(320)
  email!: string;
}

export class GerarOrcamentoDto implements GerarOrcamentoPayload {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  osId!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => ClienteDto)
  cliente!: ClienteDto;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ItemDto)
  itens!: ItemDto[];
}

export class CancelarOrcamentoDto implements CancelarOrcamentoPayload {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  osId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

export type ResultadoValidacao<T> =
  { ok: true; valor: T } | { ok: false; motivo: string };

function mensagens(erros: ValidationError[], prefixo = ''): string[] {
  return erros.flatMap((erro) => {
    const caminho = `${prefixo}${erro.property}`;
    const proprias = Object.values(erro.constraints ?? {}).map(
      (m) => `${caminho}: ${m}`,
    );
    return [...proprias, ...mensagens(erro.children ?? [], `${caminho}.`)];
  });
}

export function validarPayload<T extends object>(
  tipo: new () => T,
  payload: unknown,
): ResultadoValidacao<T> {
  if (typeof payload !== 'object' || payload === null) {
    return { ok: false, motivo: 'Payload ausente ou não é um objeto' };
  }
  const instancia = plainToInstance(tipo, payload);
  const erros = validateSync(instancia, { whitelist: true });
  if (erros.length > 0) {
    return {
      ok: false,
      motivo: `Payload inválido: ${mensagens(erros).join('; ')}`,
    };
  }
  return { ok: true, valor: instancia };
}

// Para identificar a OS na resposta de falha, mesmo com o payload inválido.
export function osIdDe(payload: unknown): string | null {
  const osId = (payload as { osId?: unknown } | null)?.osId;
  return typeof osId === 'string' && osId.length > 0 ? osId : null;
}
