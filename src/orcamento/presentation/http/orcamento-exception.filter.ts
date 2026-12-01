import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  OrcamentoError,
  type OrcamentoErrorCode,
} from '../../domain/orcamento.errors';
import { paginaErro } from './aprovacao.pages';

const STATUS: Record<OrcamentoErrorCode, HttpStatus> = {
  ORCAMENTO_INVALIDO: HttpStatus.UNPROCESSABLE_ENTITY,
  ORCAMENTO_NAO_ENCONTRADO: HttpStatus.NOT_FOUND,
  TRANSICAO_INVALIDA: HttpStatus.CONFLICT,
  TOKEN_INVALIDO: HttpStatus.BAD_REQUEST,
  TOKEN_EXPIRADO: HttpStatus.GONE,
};

// Erros de domínio -> HTTP. Nas rotas /aprovacao (abertas no navegador pelo
// cliente) a resposta é uma página, nas demais é JSON.
@Catch(OrcamentoError)
export class OrcamentoExceptionFilter implements ExceptionFilter {
  catch(error: OrcamentoError, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const statusCode = STATUS[error.code];
    if (req.path.startsWith('/aprovacao')) {
      res.status(statusCode).type('html').send(paginaErro(error.message));
      return;
    }
    res.status(statusCode).json({
      statusCode,
      error: error.code,
      message: error.message,
    });
  }
}
