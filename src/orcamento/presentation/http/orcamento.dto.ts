import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { Orcamento, OrcamentoStatus } from '../../domain/orcamento.entity';

export class ItemResponseDto {
  @ApiProperty({ enum: ['SERVICO', 'PECA'], example: 'SERVICO' })
  tipo!: 'SERVICO' | 'PECA';
  @ApiProperty({ description: 'Id do serviço ou da peça', example: 'srv-001' })
  referenciaId!: string;
  @ApiProperty({ example: 'Troca de óleo' }) descricao!: string;
  @ApiProperty({ example: 1 }) quantidade!: number;
  @ApiProperty({ description: 'Em centavos', example: 15000 })
  precoUnitarioCentavos!: number;
}

export class ClienteResponseDto {
  @ApiProperty({ example: 'Maria Silva' }) nome!: string;
  @ApiProperty({ example: 'maria@example.com' }) email!: string;
}

// Corpo dos erros de domínio em JSON (nas rotas /aprovacao a resposta é uma
// página HTML).
export class ErroResponseDto {
  @ApiProperty({ example: 404 }) statusCode!: number;
  @ApiProperty({ example: 'ORCAMENTO_NAO_ENCONTRADO' }) error!: string;
  @ApiProperty({ example: "Orçamento '4f1c...' não encontrado" })
  message!: string;
}

// O token de aprovação nunca sai nas respostas: só vai no e-mail do cliente.
export class OrcamentoResponseDto {
  @ApiProperty({
    format: 'uuid',
    example: '6f1c1d0e-1d4e-4b3a-9a0e-0c3f6a4b1a11',
  })
  id!: string;
  @ApiProperty({ description: 'Ordem de serviço', example: 'os-1042' })
  osId!: string;
  @ApiProperty({
    enum: ['PENDENTE_APROVACAO', 'APROVADO', 'RECUSADO', 'CANCELADO'],
    example: 'PENDENTE_APROVACAO',
  })
  status!: OrcamentoStatus;
  @ApiProperty({ type: ClienteResponseDto }) cliente!: ClienteResponseDto;
  @ApiProperty({ type: [ItemResponseDto] }) itens!: ItemResponseDto[];
  @ApiProperty({ description: 'Em centavos', example: 20000 })
  valorTotalCentavos!: number;
  @ApiPropertyOptional({
    description: 'Só quando RECUSADO',
    example: 'Muito caro',
  })
  motivoRecusa?: string;
  @ApiProperty({ example: '2026-12-01T12:00:00.000Z' }) criadoEm!: Date;
  @ApiProperty({ example: '2026-12-01T12:00:00.000Z' }) atualizadoEm!: Date;

  static from(o: Orcamento): OrcamentoResponseDto {
    return {
      id: o.id,
      osId: o.osId,
      status: o.status,
      cliente: { nome: o.clienteNome, email: o.clienteEmail },
      itens: o.itens.map((i) => ({ ...i })),
      valorTotalCentavos: o.valorTotalCentavos,
      motivoRecusa: o.motivoRecusa,
      criadoEm: o.criadoEm,
      atualizadoEm: o.atualizadoEm,
    };
  }
}

export class ListarOrcamentosQueryDto {
  @ApiPropertyOptional({
    description: 'Filtra pela ordem de serviço',
    example: 'os-1042',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  osId?: string;
}

export class OrcamentoIdParamDto {
  @ApiProperty({
    format: 'uuid',
    example: '6f1c1d0e-1d4e-4b3a-9a0e-0c3f6a4b1a11',
  })
  @IsUUID()
  id!: string;
}

export class AprovacaoQueryDto {
  @ApiProperty({
    description: 'Token de uso único recebido por e-mail (vale 7 dias)',
    example: 'b1946ac92492d2347c6235b4d2611184',
  })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({ enum: ['aprovar', 'recusar'], example: 'aprovar' })
  @IsIn(['aprovar', 'recusar'])
  acao!: 'aprovar' | 'recusar';
}

export class ProcessarAprovacaoBodyDto {
  @ApiPropertyOptional({
    description: 'Motivo da recusa (até 500 caracteres)',
    maxLength: 500,
    example: 'Prefiro fazer o serviço em outra oficina',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Type(() => String)
  motivo?: string;
}
