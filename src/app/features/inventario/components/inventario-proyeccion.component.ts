import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';

export interface ProyeccionMaterial {
  productoId: number; producto: string; unidadMedida: string;
  stockActual: number; stockMinimo: number; stockVerificado: boolean; pendiente: number;
  consumoProyectado: number | null; demandaHastaFin: number | null; stockProyectado: number | null;
  recomendado: number | null; recomendadoConPendientes: number | null;
  modelo: 'RIDGE' | 'PROMEDIO_MOVIL' | 'SIN_DATOS'; mesesHistorico: number;
  mae: number | null; maeBaseline: number | null; mesesEvaluacion: number;
  historial: { periodo: string; consumo: number }[];
}

@Component({
  selector: 'app-inventario-proyeccion',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-[10px] font-extrabold uppercase tracking-widest text-blue-700">SIGO · Inteligencia operativa</p>
          <h2 class="text-base font-extrabold text-slate-900">{{ pedidos ? 'Recomendación de pedidos' : 'Proyección de consumo' }}</h2>
          <p class="mt-1 text-xs text-slate-500">Estimación experimental a partir de conteos y movimientos registrados.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (!pedidos) {
            <select aria-label="Periodo de proyección" [(ngModel)]="mesInterno" (ngModelChange)="reiniciar()"
              class="rounded-lg border border-slate-200 p-2 text-xs">
              @for (mes of meses; track mes) { <option [ngValue]="mes">{{ mes }}</option> }
            </select>
          }
          <button type="button" (click)="consultar()" [disabled]="!plazaId || cargando || bloqueado || !periodoValido"
            class="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            {{ cargando ? 'Calculando…' : 'Calcular proyección' }}
          </button>
        </div>
      </div>
      @if (!periodoValido) {
        <p class="mt-3 text-xs text-slate-500">El pronóstico admite el mes actual y el siguiente.</p>
      }
      @if (error) { <p role="alert" class="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{{ error }}</p> }
      @if (cargando) { <div aria-label="Calculando proyección" class="mt-4 h-20 animate-pulse rounded-lg bg-slate-100"></div> }
      @if (consultado && !cargando) {
        <p class="mt-3 text-xs text-slate-500">Solo se usan meses cerrados con al menos 80% de cobertura de conteos. Los pendientes se muestran por separado; no se da por hecha su recepción. No se envía ningún pedido automáticamente.</p>
        @if (filas.length === 0) {
          <p class="py-6 text-center text-sm text-slate-500">No hay materiales disponibles para este contexto.</p>
        } @else {
          <div class="mt-3 overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="bg-slate-50 text-slate-600">
                <tr>
                  <th class="p-2">Material / modelo</th><th class="p-2">Consumo del mes</th>
                  <th class="p-2">Stock / mínimo</th><th class="p-2">Demanda hasta fin de mes</th>
                  <th class="p-2">Saldo estimado</th><th class="p-2">Pendientes</th>
                  <th class="p-2">Reposición sugerida</th>
                  @if (pedidos) { <th class="p-2">Acción</th> }
                </tr>
              </thead>
              <tbody>
                @for (fila of filas; track fila.productoId) {
                  <tr class="border-b border-slate-100">
                    <td class="p-2">
                      <strong>{{ fila.producto }}</strong> · {{ fila.unidadMedida }}
                      <div class="text-slate-500">{{ etiqueta(fila) }} · {{ fila.mesesHistorico }} meses consecutivos</div>
                      @if (fila.mae !== null) { <div class="text-slate-500">MAE mensual: {{ fila.mae | number:'1.0-2' }} · base: {{ fila.maeBaseline | number:'1.0-2' }} ({{ fila.mesesEvaluacion }} meses)</div> }
                      @if (fila.mesesHistorico < 3) { <div class="text-amber-700">Historial insuficiente</div> }
                    </td>
                    <td class="p-2">{{ numero(fila.consumoProyectado) }}</td>
                    <td class="p-2">{{ numero(fila.stockActual) }} / {{ numero(fila.stockMinimo) }}
                      @if (!fila.stockVerificado) { <div class="text-amber-700">Stock no verificado o desactualizado</div> }
                    </td>
                    <td class="p-2">{{ numero(fila.demandaHastaFin) }}</td>
                    <td class="p-2" [class.text-rose-700]="fila.stockProyectado !== null && fila.stockProyectado < fila.stockMinimo">{{ numero(fila.stockProyectado) }}</td>
                    <td class="p-2">{{ numero(fila.pendiente) }}</td>
                    <td class="p-2 font-bold">{{ numero(fila.recomendado) }}
                      @if (fila.pendiente > 0 && fila.recomendadoConPendientes !== null) {
                        <div class="font-normal text-slate-500">Si llega lo pendiente: {{ numero(fila.recomendadoConPendientes) }}</div>
                      }
                    </td>
                    @if (pedidos) {
                      <td class="p-2"><button type="button" (click)="aplicar.emit(fila)" [disabled]="bloqueado || fila.recomendado === null || fila.recomendado <= 0"
                        class="rounded-lg bg-blue-50 px-3 py-2 font-bold text-blue-700 disabled:opacity-40">Usar cantidad</button></td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (!pedidos && filas.length === 1) {
            <div class="mt-4 rounded-lg border border-slate-100 p-3">
              <h3 class="font-bold text-slate-700">Consumo histórico estimado y proyección</h3>
              <div class="mt-3 flex h-40 items-end gap-2 overflow-x-auto">
                @for (punto of filas[0].historial; track punto.periodo) {
                  <div class="flex h-full min-w-12 flex-1 flex-col items-center justify-end">
                    <span class="text-[10px]">{{ numero(punto.consumo) }}</span>
                    <div class="w-8 rounded-t bg-blue-400" [style.height.%]="altura(punto.consumo)"></div>
                    <span class="text-[10px]">{{ punto.periodo.slice(0,7) }}</span>
                  </div>
                }
                @if (filas[0].consumoProyectado !== null) {
                  <div class="flex h-full min-w-16 flex-1 flex-col items-center justify-end">
                    <span class="text-[10px]">{{ numero(filas[0].consumoProyectado) }}</span>
                    <div class="w-8 rounded-t bg-amber-400" [style.height.%]="altura(filas[0].consumoProyectado!)"></div>
                    <span class="text-[10px]">{{ mesInterno }} (est.)</span>
                  </div>
                }
              </div>
            </div>
          }
        }
      }
    </section>
  `
})
export class InventarioProyeccionComponent implements OnChanges, OnDestroy {
  @Input() plazaId: number | null = null;
  @Input() productoId: number | null = null;
  @Input() periodo: string | null = null;
  @Input() pedidos = false;
  @Input() bloqueado = false;
  @Output() aplicar = new EventEmitter<ProyeccionMaterial>();
  filas: ProyeccionMaterial[] = [];
  meses = this.periodos();
  mesInterno = this.meses[0];
  error = ''; cargando = false; consultado = false;
  private version = 0;

  constructor(private http: HttpClient, private cdr: ChangeDetectorRef) {}
  private periodos(): string[] {
    const parts = new Intl.DateTimeFormat('en-US', {timeZone:'America/Lima', year:'numeric', month:'2-digit'}).formatToParts(new Date());
    const y = Number(parts.find(p => p.type==='year')?.value);
    const m = Number(parts.find(p => p.type==='month')?.value);
    return [0,1].map(i => { const d = new Date(Date.UTC(y,m-1+i,1)); return d.toISOString().slice(0,7); });
  }
  get periodoValido(): boolean { return this.meses.includes(this.periodo ?? this.mesInterno); }
  ngOnChanges(): void { this.reiniciar(); }
  ngOnDestroy(): void { this.version++; }
  reiniciar(): void { this.version++; this.filas=[]; this.error=''; this.cargando=false; this.consultado=false; }
  async consultar(): Promise<void> {
    if (!this.plazaId || !this.periodoValido || this.bloqueado) return;
    this.reiniciar(); const version = this.version; this.cargando=true;
    try {
      const data=await firstValueFrom(this.http.get<ProyeccionMaterial[]>(environment.apiUrl + '/inventario/prediccion',
        {params:{plazaId:this.plazaId,periodo:this.periodo ?? this.mesInterno}}));
      if(version!==this.version) return;
      this.filas=data.filter(p => this.pedidos || this.productoId===null || p.productoId===this.productoId);
      this.consultado=true;
    } catch {
      if(version===this.version) this.error='No se pudo calcular la proyección. Verifica la disponibilidad del servicio ML.';
    } finally {
      if(version===this.version) { this.cargando=false; this.cdr.detectChanges(); }
    }
  }
  numero(n: number | null): string { return n === null ? '—' : new Intl.NumberFormat('es-PE',{maximumFractionDigits:2}).format(n); }
  etiqueta(f: ProyeccionMaterial): string {
    return f.modelo==='RIDGE' ? 'Regresión Ridge (ML)' : f.modelo==='PROMEDIO_MOVIL' ? 'Promedio móvil (referencia)' : 'Sin predicción';
  }
  altura(n:number): number {
    const f=this.filas[0]; const max=Math.max(1,...f.historial.map(p=>p.consumo),f.consumoProyectado??0);
    return Math.max(2,n/max*75);
  }
}
