import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AprovarOrcamentoUseCase } from '../../application/use-cases/aprovar-orcamento.use-case';
import { ConsultarOrcamentoUseCase } from '../../application/use-cases/consultar-orcamento.use-case';
import { RecusarOrcamentoUseCase } from '../../application/use-cases/recusar-orcamento.use-case';
import {
  paginaConfirmacao,
  paginaDecisaoTomada,
  paginaResultado,
} from './aprovacao.pages';
import { AprovacaoQueryDto, ProcessarAprovacaoBodyDto } from './orcamento.dto';

// Fluxo do link enviado por e-mail, igual ao do app-oficina: o GET mostra a
// página de confirmação e o POST registra a decisão do cliente. Rotas
// públicas: o próprio token é a credencial.
@ApiTags('aprovacao')
@Controller('aprovacao')
export class AprovacaoController {
  constructor(
    private readonly consultar: ConsultarOrcamentoUseCase,
    private readonly aprovar: AprovarOrcamentoUseCase,
    private readonly recusar: RecusarOrcamentoUseCase,
  ) {}

  @Get('confirmar')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @ApiOperation({
    summary: 'Página de confirmação (link do e-mail)',
    description:
      'Mostra o formulário de confirmação da decisão. Se o orçamento já não está pendente, mostra a decisão tomada (aprovado, recusado ou cancelado). Não altera nada.',
  })
  @ApiProduces('text/html')
  @ApiResponse({
    status: 200,
    description: 'Página HTML de confirmação (ou da decisão já tomada)',
  })
  @ApiResponse({ status: 400, description: 'Token inválido (página HTML)' })
  @ApiResponse({ status: 410, description: 'Token expirado (página HTML)' })
  async confirmar(
    @Query() { token, acao }: AprovacaoQueryDto,
  ): Promise<string> {
    const orcamento = await this.consultar.porToken(token);
    if (orcamento.status !== 'PENDENTE_APROVACAO') {
      return paginaDecisaoTomada(orcamento);
    }
    return paginaConfirmacao(orcamento, token, acao);
  }

  @Post('processar')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/html; charset=utf-8')
  @ApiOperation({
    summary: 'Registra a aprovação ou recusa do cliente',
    description:
      'Efetiva a decisão e publica `billing.orcamento-aprovado` ou `billing.orcamento-recusado` na saga. O token é de uso único: depois da decisão o orçamento deixa de estar pendente.',
  })
  @ApiBody({ type: ProcessarAprovacaoBodyDto, required: false })
  @ApiProduces('text/html')
  @ApiResponse({
    status: 200,
    description: 'Decisão registrada (página HTML de resultado)',
  })
  @ApiResponse({ status: 400, description: 'Token inválido (página HTML)' })
  @ApiResponse({
    status: 409,
    description: 'Orçamento não está pendente (página HTML)',
  })
  @ApiResponse({ status: 410, description: 'Token expirado (página HTML)' })
  async processar(
    @Query() { token, acao }: AprovacaoQueryDto,
    @Body() body: ProcessarAprovacaoBodyDto,
  ): Promise<string> {
    const orcamento =
      acao === 'aprovar'
        ? await this.aprovar.executar({ token })
        : await this.recusar.executar({ token, motivo: body?.motivo });
    return paginaResultado(orcamento, acao);
  }
}
