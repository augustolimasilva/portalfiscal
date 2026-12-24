import { CRC_DISCLAIMER } from '@saas-fiscal/shared';

import type { NotificationTemplateName } from '@saas-fiscal/shared';

export type TemplateVariables = {
  clienteNome?: string;
  competencia?: string;
  riscoBrl?: string;
  qtdDivergencias?: string;
  resumo?: string;
};

/**
 * Textos definidos para alertas (Analista Fiscal / docs).
 * Sem chave de acesso e sem dados de outro tenant.
 */
export function buildWhatsAppBody(
  templateName: NotificationTemplateName,
  vars: TemplateVariables,
): string {
  const core = coreMessage(templateName, vars);
  return `${core}\n\n${CRC_DISCLAIMER}`;
}

export function buildEmailContent(
  templateName: NotificationTemplateName,
  vars: TemplateVariables,
): { subject: string; body: string } {
  const core = coreMessage(templateName, vars);
  return {
    subject: emailSubject(templateName, vars),
    body: `${core}\n\n---\n${CRC_DISCLAIMER}`,
  };
}

function coreMessage(
  templateName: NotificationTemplateName,
  vars: TemplateVariables,
): string {
  const nome = vars.clienteNome ?? 'cliente';
  const comp = vars.competencia ?? '';
  const risco = vars.riscoBrl ?? '0,00';
  const qtd = vars.qtdDivergencias ?? '0';
  const resumo = vars.resumo ?? '';

  switch (templateName) {
    case 'alerta_divergencia_ibs_cbs_v1':
      return (
        `Olá, ${nome}. Identificamos divergências de IBS/CBS na competência ${comp} ` +
        `(${qtd} ocorrência(s), risco estimado R$ ${risco}). ` +
        `Por favor, revise a classificação e os valores declarados com o contador responsável.` +
        (resumo ? ` Detalhe: ${resumo}` : '')
      );
    case 'alerta_apuracao_cbs_v1':
      return (
        `Olá, ${nome}. Concluímos o batimento da Apuração Assistida CBS da competência ${comp}. ` +
        `Há ${qtd} divergência(s)/ausência(s) com risco estimado de R$ ${risco}. ` +
        `Solicitamos a análise do profissional de contabilidade antes de qualquer ajuste.` +
        (resumo ? ` Resumo: ${resumo}` : '')
      );
    case 'alerta_relatorio_pronto_v1':
      return (
        `Olá, ${nome}. O relatório fiscal da competência ${comp} está disponível no PortalFiscal. ` +
        `Os valores foram gerados com base nas tabelas oficiais e exigem validação do CRC.` +
        (resumo ? ` ${resumo}` : '')
      );
    default: {
      const _exhaustive: never = templateName;
      return String(_exhaustive);
    }
  }
}

function emailSubject(
  templateName: NotificationTemplateName,
  vars: TemplateVariables,
): string {
  const comp = vars.competencia ? ` — ${vars.competencia}` : '';
  switch (templateName) {
    case 'alerta_divergencia_ibs_cbs_v1':
      return `Alerta de divergência IBS/CBS${comp}`;
    case 'alerta_apuracao_cbs_v1':
      return `Apuração Assistida CBS${comp}`;
    case 'alerta_relatorio_pronto_v1':
      return `Relatório fiscal disponível${comp}`;
    default: {
      const _exhaustive: never = templateName;
      return String(_exhaustive);
    }
  }
}
