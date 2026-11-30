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

/** Reposición de referencia basada solo en existencias verificadas, sin asumir recepciones. */
export function reposicionMinima(f: ProyeccionMaterial): number {
  return Math.max(0, f.stockMinimo - f.stockActual);
}

export function cantidadSugerida(f: ProyeccionMaterial): number | null {
  if (!f.stockVerificado) return null;
  return f.recomendado ?? (reposicionMinima(f) > 0 ? reposicionMinima(f) : null);
}

@Component({
  selector: 'app-inventario-proyeccion',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <p class="text-[10px] font-bold uppercase tracking-widest text-blue-700">SIGO · Inteligencia operativa</p>
          <h2 class="mt-1 text-lg font-extrabold text-slate-900">{{ pedidos ? 'Proyección de pedidos' : 'Proyección de uso de materiales' }}</h2>
          <p class="mt-1 max-w-xl text-sm leading-5 text-slate-500">{{ pedidos ? 'Calcula cuánto pedir según el consumo previsto, el stock disponible y la reserva mínima. No modifica tu pedido hasta que apliques una cantidad.' : 'Consulta cuánto se estima utilizar y qué cantidad quedaría disponible.' }}</p>
        </div>
        <span class="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">Estimaciones · {{ nombrePeriodo(periodo ?? mesInterno) }}</span>
      </div>

      <div class="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3 sm:p-4">
        @if (!pedidos) {
          <label class="min-w-40 flex-1 space-y-1 text-xs font-semibold text-slate-700 sm:flex-none">
            Periodo de proyección
            <select [(ngModel)]="mesInterno" (ngModelChange)="reiniciar()" [disabled]="cargando || bloqueado"
              class="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900">
              @for (mes of meses; track mes) { <option [ngValue]="mes">{{ nombrePeriodo(mes) }}</option> }
            </select>
          </label>
        } @else {
          <div class="flex-1">
            <p class="text-xs font-medium text-slate-500">Mes del pedido</p>
            <p class="mt-1 text-sm font-bold text-slate-900">{{ nombrePeriodo(periodo ?? mesInterno) }}</p>
          </div>
        }
        <button type="button" (click)="consultar()" [disabled]="!plazaId || cargando || bloqueado || !periodoValido"
          class="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-50 sm:w-auto">
          {{ cargando ? 'Calculando…' : consultado ? 'Actualizar proyección' : 'Generar proyección' }}
        </button>
        @if (!plazaId) { <p class="w-full text-xs text-slate-500">Selecciona una plaza para continuar.</p> }
        @if (!periodoValido) { <p class="w-full text-xs text-amber-700">Solo puedes proyectar el mes actual o el siguiente.</p> }
      </div>

      @if (pedidos) {
        <div class="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
          <span><span class="mr-1 inline-block h-2 w-2 rounded-full bg-blue-600"></span>Pronóstico: consumo estimado + stock mínimo</span>
          <span><span class="mr-1 inline-block h-2 w-2 rounded-full bg-amber-500"></span>Reposición mínima: solo faltante actual</span>
        </div>
      }
      @if (error) {
        <p role="alert" class="mt-4 rounded-xl border border-rose-100 bg-rose-50 p-3 text-sm text-rose-700">{{ error }}</p>
      }
      @if (cargando) {
        <div role="status" class="mt-4 space-y-3" aria-live="polite">
          <p class="text-xs text-slate-500">Analizando historial y stock de los materiales…</p>
          <div class="grid gap-3 sm:grid-cols-3">
            @for (i of [1,2,3]; track i) { <div class="h-20 animate-pulse rounded-xl bg-slate-100"></div> }
          </div>
          <div class="h-36 animate-pulse rounded-xl bg-slate-100"></div>
        </div>
      } @else if (!consultado && !error) {
        <div class="mt-4 rounded-xl border border-dashed border-slate-200 p-6 text-center">
          <p class="text-sm font-semibold text-slate-700">Aún no has generado una proyección</p>
          <p class="mt-1 text-xs text-slate-500">Elige el periodo y pulsa Generar proyección.</p>
        </div>
      }
      @if (consultado && !cargando) {
        @if (filas.length === 0) {
          <p class="mt-4 rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">No hay materiales disponibles para esta selección.</p>
        } @else {
          <div class="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumen de materiales">
            <article class="rounded-xl border border-slate-200 p-3">
              <p class="text-xs font-medium text-slate-500">Materiales analizados</p>
              <p class="mt-1 text-2xl font-extrabold tabular-nums text-slate-900">{{ filas.length }}</p>
            </article>
            <article class="rounded-xl border border-slate-200 p-3">
              <p class="text-xs font-medium text-slate-500">Stock actual bajo el mínimo</p>
              <p class="mt-1 text-2xl font-extrabold tabular-nums text-rose-700">{{ cantidadStockBajo }}</p>
              <p class="mt-1 text-xs text-slate-500">{{ numero(cantidadStockBajo) }} de {{ filas.length }} materiales</p>
            </article>
            <article class="rounded-xl border border-slate-200 p-3">
              <p class="text-xs font-medium text-slate-500">{{ pedidos ? 'Con pedido sugerido' : 'Riesgo proyectado' }}</p>
              <p class="mt-1 text-2xl font-extrabold tabular-nums text-blue-700">{{ pedidos ? cantidadReposicion : cantidadRiesgoProyectado }}</p>
              <p class="mt-1 text-xs text-slate-500">{{ pedidos ? 'Incluye reposición mínima verificada' : 'Saldo futuro bajo el mínimo' }}</p>
            </article>
            <article class="rounded-xl border border-slate-200 p-3">
              <p class="text-xs font-medium text-slate-500">Por revisar</p>
              <p class="mt-1 text-2xl font-extrabold tabular-nums text-amber-700">{{ cantidadRevision }}</p>
              <p class="mt-1 text-xs text-slate-500">Sin datos suficientes o stock sin verificar</p>
            </article>
          </div>
          <p class="mt-2 text-xs text-slate-500">Los indicadores cuentan materiales, no suman unidades diferentes. Un material puede necesitar reposición y revisión.</p>

          @if (filas.length > 1) {
            <div class="mt-5 flex flex-wrap items-end gap-3">
              <label class="min-w-40 flex-1 space-y-1 text-xs font-semibold text-slate-700">
                Buscar material
                <input type="search" [(ngModel)]="busqueda" placeholder="Nombre del material"
                  class="block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal" />
              </label>
              <label class="min-w-36 space-y-1 text-xs font-semibold text-slate-700">
                Mostrar
                <select [(ngModel)]="filtro" class="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal">
                  <option value="TODOS">Todos</option>
                  <option value="REPOSICION">Necesitan reposición</option>
                  <option value="RIESGO">Stock actual o proyectado bajo el mínimo</option>
                  <option value="REVISION">Por revisar</option>
                </select>
              </label>
              <p class="w-full text-xs text-slate-500">{{ filasVisibles.length }} de {{ filas.length }} materiales · Prioridad de reposición primero</p>
            </div>
          }

          <div class="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
            @for (fila of filasVisibles; track fila.productoId) {
              <article class="min-w-0 rounded-xl border border-slate-200 p-4" [ngClass]="filas.length === 1 ? 'xl:col-span-2' : ''">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div class="min-w-0">
                    <h3 class="break-words text-sm font-extrabold text-slate-900">{{ fila.producto }}</h3>
                    <p class="mt-0.5 text-xs text-slate-500">Unidad: {{ fila.unidadMedida }}</p>
                  </div>
                  <span class="rounded-md px-2 py-1 text-xs font-semibold"
                    [ngClass]="riesgo(fila) ? 'bg-rose-50 text-rose-700' : requiereRevision(fila) ? 'bg-amber-50 text-amber-800' : necesitaReposicion(fila) ? 'bg-blue-50 text-blue-800' : 'bg-emerald-50 text-emerald-700'">
                    {{ estado(fila) }}
                  </span>
                </div>

                <div class="mt-3 rounded-xl bg-blue-50 p-3">
                  <p class="text-xs font-semibold text-blue-800">{{ pedidos ? (fila.recomendado !== null ? 'Pedido sugerido por pronóstico' : 'Reposición mínima operativa') : 'Consumo estimado del mes' }}</p>
                  <div class="mt-1 flex flex-wrap items-baseline gap-2">
                    <strong class="text-3xl font-extrabold tabular-nums text-blue-900">{{ (pedidos ? sugerencia(fila) : fila.consumoProyectado) === null ? 'Sin datos' : numero(pedidos ? sugerencia(fila) : fila.consumoProyectado) }}</strong>
                    <span class="text-xs text-blue-700">{{ fila.unidadMedida }}</span>
                  </div>
                  <p class="mt-1 text-xs text-blue-800">{{ pedidos ? (!fila.stockVerificado ? 'Verifica el stock antes de aplicar una cantidad.' : fila.recomendado === null ? 'Referencia por stock mínimo; no es una predicción de consumo.' : 'No presupone la recepción de pedidos pendientes.') : fila.consumoProyectado === null ? 'No hay historial suficiente para estimar el consumo.' : 'Estimación del consumo mensual completo.' }}</p>
                </div>

                @if (pedidos) {
                  <div class="mt-3 rounded-xl border border-slate-200 p-3">
                    <h4 class="text-xs font-bold text-slate-800">¿Cómo se obtiene la cantidad?</h4>
                    @if (fila.recomendado !== null && fila.demandaHastaFin !== null && fila.stockVerificado) {
                      <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <div class="rounded-lg bg-slate-50 p-2"><p class="text-[11px] text-slate-500">Consumo hasta fin del periodo</p><strong class="mt-1 block text-lg text-slate-800">{{ numero(fila.demandaHastaFin) }}</strong></div>
                        <div class="rounded-lg bg-slate-50 p-2"><p class="text-[11px] text-slate-500">+ Reserva mínima</p><strong class="mt-1 block text-lg text-slate-800">{{ numero(fila.stockMinimo) }}</strong></div>
                        <div class="rounded-lg bg-slate-50 p-2"><p class="text-[11px] text-slate-500">− Stock disponible</p><strong class="mt-1 block text-lg text-slate-800">{{ numero(fila.stockActual) }}</strong></div>
                        <div class="rounded-lg bg-blue-50 p-2"><p class="text-[11px] font-semibold text-blue-700">= Cantidad a pedir</p><strong class="mt-1 block text-lg text-blue-800">{{ numero(fila.recomendado) }}</strong></div>
                      </div>
                      <p class="mt-2 text-xs text-slate-500">Si el resultado es negativo, se recomienda 0. El consumo hasta fin del periodo incluye los días restantes del mes actual si eliges el siguiente.</p>
                    } @else if (fila.stockVerificado && fila.recomendado === null && stockBajo(fila)) {
                      <p class="mt-2 text-sm font-semibold text-slate-800">{{ numero(fila.stockMinimo) }} mínimo − {{ numero(fila.stockActual) }} disponible = {{ numero(minimo(fila)) }} {{ fila.unidadMedida }}</p>
                      <p class="mt-1 text-xs text-slate-500">Solo cubre el faltante actual; no estima el consumo futuro.</p>
                    } @else {
                      <p class="mt-2 text-xs text-slate-500">{{ !fila.stockVerificado ? 'Confirma el conteo antes de usar una sugerencia.' : 'No hay pronóstico disponible para calcular la demanda futura.' }}</p>
                    }
                    @if (fila.stockVerificado && sugerencia(fila) !== null && sugerencia(fila)! > 0) {
                      <div class="mt-3 border-t border-slate-100 pt-3">
                        <div class="flex justify-between gap-2 text-xs"><span class="font-semibold text-slate-600">Saldo si recibes este pedido y se cumple el consumo previsto</span><strong class="text-blue-700">{{ fila.demandaHastaFin !== null ? numero(fila.stockActual + sugerencia(fila)! - fila.demandaHastaFin) : 'No estimable' }}</strong></div>
                        <p class="mt-1 text-xs text-slate-500">No incluye entregas pendientes. La recepción y el consumo son supuestos, no hechos.</p>
                      </div>
                    }
                  </div>
                }
                <div class="mt-4 rounded-xl border border-slate-200 p-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h4 class="text-xs font-bold text-slate-800">Nivel de stock</h4>
                    <span class="text-xs font-semibold" [ngClass]="stockBajo(fila) ? 'text-rose-700' : 'text-slate-600'">{{ fila.stockVerificado ? 'Conteo verificado' : 'Stock por verificar' }}</span>
                  </div>
                  <div class="mt-3 space-y-3" role="img" [attr.aria-label]="'Stock actual ' + numero(fila.stockActual) + ', mínimo ' + numero(fila.stockMinimo)">
                    <div>
                      <div class="mb-1 flex justify-between gap-2 text-xs"><span class="text-slate-600">Disponible ahora</span><strong>{{ numero(fila.stockActual) }} {{ fila.unidadMedida }}</strong></div>
                      <div class="h-3 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full" [ngClass]="stockBajo(fila) ? 'bg-rose-500' : 'bg-blue-600'" [style.width.%]="barraStock(fila, fila.stockActual)"></div></div>
                    </div>
                    <div>
                      <div class="mb-1 flex justify-between gap-2 text-xs"><span class="text-slate-600">Mínimo necesario</span><strong>{{ numero(fila.stockMinimo) }} {{ fila.unidadMedida }}</strong></div>
                      <div class="h-3 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full bg-slate-400" [style.width.%]="barraStock(fila, fila.stockMinimo)"></div></div>
                    </div>
                    @if (fila.stockProyectado !== null) {
                      <div>
                        <div class="mb-1 flex justify-between gap-2 text-xs"><span class="text-slate-600">Saldo futuro estimado</span><strong>{{ numero(fila.stockProyectado) }} {{ fila.unidadMedida }}</strong></div>
                        <div class="h-3 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full" [ngClass]="riesgoProyectado(fila) ? 'bg-amber-500' : 'bg-teal-500'" [style.width.%]="barraStock(fila, fila.stockProyectado)"></div></div>
                      </div>
                    }
                  </div>
                  @if (stockBajo(fila)) {
                    <p class="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs font-semibold text-rose-700">Faltan {{ numero(minimo(fila)) }} {{ fila.unidadMedida }} para alcanzar el mínimo{{ fila.stockVerificado ? '.' : ' (según stock registrado; confirma el conteo).' }}</p>
                    @if (fila.pendiente > 0) {
                      <p class="mt-2 text-xs text-slate-500">Si recibes lo pendiente, faltaría {{ numero(minimoTrasPendientes(fila)) }} {{ fila.unidadMedida }} para el mínimo, sin considerar consumo futuro.</p>
                    }
                  }
                </div>
                <div class="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                  <div><p class="text-xs text-slate-500">Stock actual</p><strong class="mt-1 block tabular-nums text-slate-900">{{ numero(fila.stockActual) }}</strong></div>
                  <div><p class="text-xs text-slate-500">Stock mínimo</p><strong class="mt-1 block tabular-nums text-slate-900">{{ numero(fila.stockMinimo) }}</strong></div>
                  <div><p class="text-xs text-slate-500">Consumo hasta fin de mes</p><strong class="mt-1 block tabular-nums text-slate-900">{{ numero(fila.demandaHastaFin) }}</strong></div>
                  <div><p class="text-xs text-slate-500">Saldo estimado</p><strong class="mt-1 block tabular-nums" [ngClass]="riesgoProyectado(fila) ? 'text-rose-700' : 'text-slate-900'">{{ numero(fila.stockProyectado) }}</strong></div>
                  <div><p class="text-xs text-slate-500">Por recibir</p><strong class="mt-1 block tabular-nums text-slate-900">{{ numero(fila.pendiente) }}</strong></div>
                  <div><p class="text-xs text-slate-500">{{ pedidos ? 'Consumo del mes' : fila.recomendado !== null ? 'Reposición sugerida' : 'Reposición mínima' }}</p><strong class="mt-1 block tabular-nums text-slate-900">{{ numero(pedidos ? fila.consumoProyectado : sugerencia(fila)) }}</strong></div>
                </div>
                @if (fila.pendiente > 0 && fila.recomendadoConPendientes !== null) {
                  <p class="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs leading-5 text-slate-700"><strong>Escenario alternativo:</strong> si recibes todo lo pendiente, bastaría pedir <strong>{{ numero(fila.recomendadoConPendientes) }} {{ fila.unidadMedida }}</strong>. La cantidad principal no descuenta entregas aún no recibidas.</p>
                }
                @if (!fila.stockVerificado || fila.mesesHistorico < 3 || fila.modelo === 'SIN_DATOS') {
                  <div class="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs leading-5 text-amber-800">
                    @if (!fila.stockVerificado) { <p>Stock sin verificar o desactualizado. Revisa el último conteo.</p> }
                    @if (fila.mesesHistorico < 3 || fila.modelo === 'SIN_DATOS') { <p>Historial insuficiente para una predicción confiable. No interpretes un dato vacío como cero.</p> }
                  </div>
                }
                @if (pedidos) {
                  <button type="button" (click)="aplicar.emit(fila)" [disabled]="bloqueado || !necesitaReposicion(fila)"
                    class="mt-3 w-full rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:bg-slate-100 disabled:text-slate-500">
                    {{ necesitaReposicion(fila) ? 'Usar ' + numero(sugerencia(fila)) + ' ' + fila.unidadMedida + ' en mi pedido' : !fila.stockVerificado ? 'Verifica el stock' : fila.recomendado === 0 ? 'No necesita pedido según pronóstico' : 'Sin sugerencia disponible' }}
                  </button>
                  <p class="mt-1.5 text-xs text-slate-500">Se copia al listado del pedido. Puedes modificarla antes de revisar y enviar.</p>
                }

                <details class="mt-4 border-t border-slate-100 pt-3" [open]="!pedidos && filas.length === 1">
                  <summary class="cursor-pointer text-xs font-semibold text-slate-700">{{ pedidos ? 'Ver cómo se calculó' : 'Ver historial y método de cálculo' }}</summary>
                  <p class="mt-2 text-xs leading-5 text-slate-500">{{ etiqueta(fila) }} · {{ fila.mesesHistorico }} meses consecutivos de historial</p>
                  @if (fila.mae !== null) {
                    <p class="text-xs leading-5 text-slate-500">Error medio absoluto (MAE): {{ numero(fila.mae) }} · referencia: {{ numero(fila.maeBaseline) }} · {{ fila.mesesEvaluacion }} meses evaluados.</p>
                  }
                  @if (!pedidos && (fila.historial.length > 0 || fila.consumoProyectado !== null)) {
                    <p class="mt-3 text-xs font-semibold text-slate-700">Consumo por mes ({{ fila.unidadMedida }})</p>
                    <div class="mt-2 flex h-40 items-end gap-2 overflow-x-auto" aria-label="Consumo histórico y proyectado">
                      @for (punto of fila.historial; track punto.periodo) {
                        <div class="flex h-full min-w-14 flex-1 flex-col items-center justify-end">
                          <span class="text-xs tabular-nums text-slate-700">{{ numero(punto.consumo) }}</span>
                          <div class="w-7 rounded-t bg-blue-400" [style.height.%]="altura(fila, punto.consumo)"></div>
                          <span class="mt-1 whitespace-nowrap text-[10px] text-slate-500">{{ punto.periodo.slice(0,7) }}</span>
                        </div>
                      }
                      @if (fila.consumoProyectado !== null) {
                        <div class="flex h-full min-w-16 flex-1 flex-col items-center justify-end">
                          <span class="text-xs font-semibold tabular-nums text-amber-800">{{ numero(fila.consumoProyectado) }}</span>
                          <div class="w-7 rounded-t bg-amber-400" [style.height.%]="altura(fila, fila.consumoProyectado)"></div>
                          <span class="mt-1 whitespace-nowrap text-[10px] text-slate-500">{{ mesInterno }} (est.)</span>
                        </div>
                      }
                    </div>
                    <div class="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
                      <span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-blue-400"></span>Histórico estimado</span>
                      <span><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-400"></span>Proyección</span>
                    </div>
                  }
                </details>
              </article>
            } @empty {
              <p class="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500 xl:col-span-2">Ningún material coincide con los filtros.</p>
            }
          </div>
          <p class="mt-5 border-t border-slate-100 pt-3 text-xs leading-5 text-slate-500">Estimación experimental basada en meses cerrados con al menos 80% de cobertura de conteos. Los pedidos pendientes no se consideran recibidos y no se envía ningún pedido automáticamente. — significa dato no disponible.</p>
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
  busqueda = '';
  filtro: 'TODOS' | 'REPOSICION' | 'RIESGO' | 'REVISION' = 'TODOS';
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
  reiniciar(): void { this.version++; this.filas=[]; this.error=''; this.cargando=false; this.consultado=false; this.busqueda=''; this.filtro='TODOS'; }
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
  nombrePeriodo(periodo: string): string {
    const [anio, mes] = periodo.split('-').map(Number);
    if (!Number.isInteger(anio) || !Number.isInteger(mes) || mes < 1 || mes > 12) return periodo;
    return new Intl.DateTimeFormat('es-PE', {month:'long', year:'numeric', timeZone:'UTC'}).format(new Date(Date.UTC(anio, mes - 1, 1)));
  }
  minimo(f: ProyeccionMaterial): number { return reposicionMinima(f); }
  minimoTrasPendientes(f: ProyeccionMaterial): number { return Math.max(0, f.stockMinimo - f.stockActual - f.pendiente); }
  sugerencia(f: ProyeccionMaterial): number | null { return cantidadSugerida(f); }
  necesitaReposicion(f: ProyeccionMaterial): boolean { return (cantidadSugerida(f) ?? 0) > 0; }
  stockBajo(f: ProyeccionMaterial): boolean { return f.stockActual < f.stockMinimo; }
  riesgoProyectado(f: ProyeccionMaterial): boolean { return f.stockProyectado !== null && f.stockProyectado < f.stockMinimo; }
  riesgo(f: ProyeccionMaterial): boolean { return this.stockBajo(f) || this.riesgoProyectado(f); }
  barraStock(f: ProyeccionMaterial, valor: number): number {
    const max = Math.max(1, f.stockActual, f.stockMinimo, f.stockProyectado ?? 0);
    return Math.max(0, Math.min(100, valor / max * 100));
  }
  get cantidadStockBajo(): number { return this.filas.filter(f => this.stockBajo(f)).length; }
  get cantidadRiesgoProyectado(): number { return this.filas.filter(f => this.riesgoProyectado(f)).length; }
  requiereRevision(f: ProyeccionMaterial): boolean {
    return !f.stockVerificado || f.mesesHistorico < 3 || f.modelo === 'SIN_DATOS' || f.recomendado === null || f.consumoProyectado === null;
  }
  estado(f: ProyeccionMaterial): string {
    if (this.stockBajo(f)) return this.requiereRevision(f) ? 'Stock bajo · revisar' : 'Stock bajo';
    if (this.riesgoProyectado(f)) return 'Riesgo proyectado';
    if (this.requiereRevision(f)) return 'Por revisar';
    if (this.necesitaReposicion(f)) return 'Reponer';
    if (this.riesgo(f)) return 'Saldo bajo el mínimo';
    return 'Sin reposición sugerida';
  }
  get cantidadReposicion(): number { return this.filas.filter(f => this.necesitaReposicion(f)).length; }
  get cantidadRiesgo(): number { return this.filas.filter(f => this.riesgo(f)).length; }
  get cantidadRevision(): number { return this.filas.filter(f => this.requiereRevision(f)).length; }
  get filasVisibles(): ProyeccionMaterial[] {
    const q = this.busqueda.trim().toLocaleLowerCase('es-PE');
    const prioridad = (f: ProyeccionMaterial) => this.necesitaReposicion(f) || this.riesgo(f) ? 0 : this.requiereRevision(f) ? 1 : 2;
    return this.filas.filter(f => (!q || f.producto.toLocaleLowerCase('es-PE').includes(q)) &&
      (this.filtro === 'TODOS' || (this.filtro === 'REPOSICION' && this.necesitaReposicion(f)) ||
       (this.filtro === 'RIESGO' && this.riesgo(f)) || (this.filtro === 'REVISION' && this.requiereRevision(f))))
      .sort((a,b) => prioridad(a) - prioridad(b) || a.producto.localeCompare(b.producto, 'es-PE'));
  }
  altura(f: ProyeccionMaterial, n: number): number {
    const max = Math.max(1, ...f.historial.map(p => p.consumo), f.consumoProyectado ?? 0);
    return Math.max(0, n / max * 72);
  }
}
