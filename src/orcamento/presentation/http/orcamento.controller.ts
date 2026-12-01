import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ConsultarOrcamentoUseCase } from '../../application/use-cases/consultar-orcamento.use-case';
import {
  ListarOrcamentosQueryDto,
  OrcamentoIdParamDto,
  OrcamentoResponseDto,
} from './orcamento.dto';

// Rotas públicas: autenticação fica com o API Gateway (KAN-90).
@ApiTags('orcamentos')
@Controller('orcamentos')
export class OrcamentoController {
  constructor(private readonly consultar: ConsultarOrcamentoUseCase) {}

  @Get()
  @ApiOperation({ summary: 'Lista orçamentos, opcionalmente de uma OS' })
  @ApiOkResponse({ type: [OrcamentoResponseDto] })
  async listar(
    @Query() query: ListarOrcamentosQueryDto,
  ): Promise<OrcamentoResponseDto[]> {
    const orcamentos = await this.consultar.listar({ osId: query.osId });
    return orcamentos.map((o) => OrcamentoResponseDto.from(o));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consulta um orçamento pelo id' })
  @ApiOkResponse({ type: OrcamentoResponseDto })
  @ApiResponse({ status: 400, description: 'id inválido' })
  @ApiResponse({ status: 404, description: 'Orçamento não encontrado' })
  async buscar(
    @Param() { id }: OrcamentoIdParamDto,
  ): Promise<OrcamentoResponseDto> {
    return OrcamentoResponseDto.from(await this.consultar.porId(id));
  }
}
