import { BadRequestException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { ReportsService } from './reports.service';
import { toCsv, toHtml, toJUnit, toPdf } from './report-formatters';

@ApiTags('reports')
@Controller({ version: '1' })
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('executions/:id/report')
  @ApiQuery({ name: 'format', enum: ['json', 'html', 'pdf', 'csv', 'junit'], required: false })
  async report(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @Query('format') format = 'json',
    @Query('onlyFailed') onlyFailed?: string,
    @Query('download') download?: string,
  ) {
    const failedOnly = onlyFailed === 'true';
    if (format === 'json' && download !== 'true') return this.reports.build(u, id, { onlyFailed: failedOnly });
    const r = await this.reports.build(u, id, { embedScreenshots: format === 'html', onlyFailed: failedOnly });
    const base = `testhub-run-${r.runNumber}${failedOnly ? '-failed' : ''}`;
    const send = (body: string | Buffer, type: string, ext: string) => {
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Disposition', `${download === 'false' ? 'inline' : 'attachment'}; filename="${base}.${ext}"`);
      return new StreamableFile(Buffer.isBuffer(body) ? body : Buffer.from(body));
    };
    switch (format) {
      case 'json':
        return send(JSON.stringify(r, null, 2), 'application/json', 'json');
      case 'html':
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
        return send(toHtml(r), 'text/html; charset=utf-8', 'html');
      case 'csv':
        return send(toCsv(r), 'text/csv; charset=utf-8', 'csv');
      case 'junit':
        return send(toJUnit(r), 'application/xml', 'xml');
      case 'pdf':
        return send(await toPdf(r), 'application/pdf', 'pdf');
      default:
        throw new BadRequestException('format must be one of json, html, pdf, csv, junit');
    }
  }

  @Get('reports/compare')
  compare(@CurrentUser() u: AuthUser, @Query('a', ParseUUIDPipe) a: string, @Query('b', ParseUUIDPipe) b: string) {
    return this.reports.compare(u, a, b);
  }

  @Get('executions/:id/compare-previous')
  async comparePrevious(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const prev = await this.reports.previousOf(u, id);
    if (!prev) throw new NotFoundException('No previous comparable execution');
    return { previous: prev, ...(await this.reports.compare(u, prev.id, id)) };
  }
}
