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
  @ApiProperty({ enum: ['SERVICO', 'PECA'] }) tipo!: 'SERVICO' | 'PECA';
  @ApiProperty() referenciaId!: string;
  @ApiProperty() descricao!: string;
  @ApiProperty() quantidade!: number;
  @ApiProperty({ description: 'Em centavos' }) precoUnitarioCentavos!: number;
}

export class ClienteResponseDto {
  @ApiProperty() nome!: string;
  @ApiProperty() email!: string;
}

// O token de aprovação nunca sai nas respostas: só vai no e-mail do cliente.
export class OrcamentoResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() osId!: string;
  @ApiProperty({
    enum: ['PENDENTE_APROVACAO', 'APROVADO', 'RECUSADO', 'CANCELADO'],
  })
  status!: OrcamentoStatus;
  @ApiProperty({ type: ClienteResponseDto }) cliente!: ClienteResponseDto;
  @ApiProperty({ type: [ItemResponseDto] }) itens!: ItemResponseDto[];
  @ApiProperty({ description: 'Em centavos' }) valorTotalCentavos!: number;
  @ApiPropertyOptional() motivoRecusa?: string;
  @ApiProperty() criadoEm!: Date;
  @ApiProperty() atualizadoEm!: Date;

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
  @ApiPropertyOptional({ description: 'Filtra pela ordem de serviço' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  osId?: string;
}

export class OrcamentoIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class AprovacaoQueryDto {
  @ApiProperty({ description: 'Token recebido por e-mail' })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({ enum: ['aprovar', 'recusar'] })
  @IsIn(['aprovar', 'recusar'])
  acao!: 'aprovar' | 'recusar';
}

export class ProcessarAprovacaoBodyDto {
  @ApiPropertyOptional({ description: 'Motivo da recusa' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Type(() => String)
  motivo?: string;
}
