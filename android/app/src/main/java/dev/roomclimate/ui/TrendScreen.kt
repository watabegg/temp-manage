package dev.roomclimate.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

private data class PlotValue(val min: Double?,val max: Double?,val average: Double?,val count: Long,val gap: Boolean)
private fun SeriesBucket.value(panel: Int) = when(panel) {
    0 -> temperatureC.let { PlotValue(it.min,it.max,it.avg,it.count,it.gap) }
    1 -> outdoorTemperatureC.let { PlotValue(it.min,it.max,it.avg,it.count,it.gap) }
    else -> relativeHumidityPct.let { PlotValue(it.min,it.max,it.avg,it.count,it.gap) }
}
fun comfortBand(settings: SettingsValues, at: Instant): SettingsBand {
    val asleep=sleepWindow(at,settings.sleep.start,settings.sleep.end)!=null
    return when(settings.season) {
        CommonSeason.heat -> if(asleep)settings.comfortBands.heat.sleep else settings.comfortBands.heat.day
        CommonSeason.cool -> if(asleep)settings.comfortBands.cool.sleep else settings.comfortBands.cool.day
    }
}
@Composable fun Segments(labels: List<Int>, selected: Int, onSelect: (Int)->Unit) {
    Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer,MaterialTheme.shapes.medium).padding(3.dp),horizontalArrangement=Arrangement.spacedBy(3.dp)) {
        labels.forEachIndexed { i,key ->
            TextButton({onSelect(i)},Modifier.weight(1f).heightIn(min=48.dp).semantics { this.selected=selected==i;role=Role.Tab },
                shape=MaterialTheme.shapes.extraSmall,contentPadding=PaddingValues(4.dp),
                colors=ButtonDefaults.textButtonColors(containerColor=if(selected==i)MaterialTheme.colorScheme.surfaceContainerLowest else Color.Transparent,contentColor=MaterialTheme.colorScheme.onSurface)) {Label(key)}
        }
    }
}
@Composable fun TrendScreen(vm: ClimateViewModel,state: ClimateState) {
    val hours by vm.rangeHours.collectAsStateWithLifecycle()
    TrendContent(state,hours){vm.series(it)}
}
@Composable fun TrendContent(state: ClimateState,hours: Int,onRange: (Int)->Unit) {
    Column(Modifier.padding(horizontal=20.dp,vertical=8.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Segments(listOf(R.string.trends_range_6h,R.string.trends_range_24h,R.string.trends_range_7d),listOf(6,24,168).indexOf(hours)){onRange(listOf(6,24,168)[it])}
        val series=state.series
        if(series==null || series.points.isEmpty()) {Label(R.string.trends_empty);return@Column}
        val markers=state.trend?.items ?: state.events
        state.status?.sensor?.let {
            FlowRow(horizontalArrangement=Arrangement.spacedBy(12.dp)) {
                SmallLabel(R.string.home_age_at_time,localTime(it.fetchedAt))
                MeasurementTime(it.measuredAt)
            }
        }
        listOf(0,2,1).forEach {panel->
            if(panel>0)HorizontalDivider()
            ClimatePlot(series,state.settings?.settings,markers,panel,hours==168)
        }
        Row(horizontalArrangement=Arrangement.spacedBy(16.dp)) {
            SmallLabel(R.string.trends_legend_band)
            SmallLabel(if(state.trend?.partial==false)R.string.trends_legend_commands else R.string.partial_commands,commandsInRange(markers,series).size)
            SmallLabel(R.string.trends_legend_gap)
        }
        state.seriesUpdatedAt?.let{SmallLabel(R.string.trends_updated_at,chartTime(it))}
    }
}
fun commandsInRange(events: List<EventsItem>,series: SeriesResponse) = events.filterIsInstance<EventsItem.Command>().filter {
    val at=it.data.dispatchedAt?.let(Instant::parse) ?: return@filter false
    at>=Instant.parse(series.from) && at<Instant.parse(series.to)
}

/** Separate axes, stepped comfort bands, explicit holes, and diamonds for sent commands. */
@Composable fun ClimatePlot(series: SeriesResponse,settings: SettingsValues?,events: List<EventsItem>,panel: Int=0,week: Boolean=false,mini: Boolean=false) {
    if(series.points.isEmpty()){Label(R.string.trends_empty);return}
    val points=plotBuckets(series)
    if(points.isEmpty()) {Label(R.string.trends_empty);return}
    var selected by remember(series,panel){mutableIntStateOf(-1)}
    val values=points.map{it.value(panel)}
    val valid=values.filter{it.count>0}
    val lo=valid.mapNotNull{it.min}.minOrNull();val hi=valid.mapNotNull{it.max}.maxOrNull()
    val count=values.sumOf{it.count}
    val average=if(count>0)values.sumOf{(it.average ?: 0.0)*it.count}/count else null
    val unit=stringResource(if(panel==2)R.string.common_unit_percent else R.string.common_unit_celsius)
    val label=stringResource(when(panel){0->R.string.trends_indoor_label;1->R.string.trends_outdoor_label;else->R.string.trends_humidity_label})
    val bands=points.map {point->settings?.let{comfortBand(it,Instant.parse(point.at))}}
    val low=if(panel==2)minOf(20.0,kotlin.math.floor((lo ?: 20.0)/10)*10) else kotlin.math.floor((minOf(lo ?: 16.0,if(panel==0)bands.filterNotNull().minOfOrNull{it.minC} ?: 16.0 else lo ?: 0.0)-1)/2)*2
    val high=if(panel==2)maxOf(80.0,kotlin.math.ceil((hi ?: 80.0)/10)*10) else kotlin.math.ceil((maxOf(hi ?: 24.0,if(panel==0)bands.filterNotNull().maxOfOrNull{it.maxC} ?: 24.0 else hi ?: 1.0)+1)/2)*2
    val commands=commandsInRange(events,series).filter{it.data.dispatchedAt!=null}
    val missing=values.indices.count {values[it].gap && (it==0 || !values[it-1].gap)}
    val summary=stringResource(R.string.chart_accessibility,localTime(series.from),localTime(series.to),label,number(lo),number(hi),unit,count,missing,commands.size)+
        if(panel==0 && bands.any{it!=null})stringResource(R.string.chart_band_summary,number(bands.filterNotNull().minOf{it.minC}),number(bands.filterNotNull().maxOf{it.maxC}))else ""
    val color=when(panel){0->MaterialTheme.colorScheme.primary;1->MaterialTheme.colorScheme.onSurfaceVariant;else->humidityColor()}
    val grid=MaterialTheme.colorScheme.outlineVariant;val hatch=MaterialTheme.colorScheme.outline
    val bandColor=MaterialTheme.colorScheme.primary.copy(alpha=.12f);val bandStroke=MaterialTheme.colorScheme.primary.copy(alpha=.36f);val commandColor=MaterialTheme.colorScheme.onSurface;val surface=MaterialTheme.colorScheme.background
    Column(verticalArrangement=Arrangement.spacedBy(4.dp)) {
    if(!mini)Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=androidx.compose.ui.Alignment.CenterVertically) {
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalAlignment=androidx.compose.ui.Alignment.CenterVertically) {
            Text(label,style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
            Text(stringResource(if(panel==2)R.string.trends_humidity_value else R.string.trends_temp_value,number(if(week)average else values.lastOrNull{it.average!=null}?.average)),style=MaterialTheme.typography.titleMedium)
        }
        Text(stringResource(when(panel){1->R.string.trends_outdoor_minmax_est;2->R.string.trends_humidity_minmax;else->R.string.trends_temp_minmax},number(lo),number(hi)),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Row(Modifier.fillMaxWidth()) {
        if(!mini)Column(Modifier.padding(end=6.dp).height(if(panel==0)190.dp else 110.dp),verticalArrangement=Arrangement.SpaceBetween) {
            listOf(high,(high+low)/2,low).forEach{Text(number(it),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
        }
        Canvas(Modifier.weight(1f).height(if(mini)128.dp else if(panel==0)190.dp else 110.dp).semantics{contentDescription=summary}
            .pointerInput(points.size){detectTapGestures{selected=(it.x/size.width*points.size).toInt().coerceIn(points.indices)}}) {
            val step=size.width/points.size;val height=size.height
            fun y(value: Double)=height-((value-low)/(high-low)*height).toFloat()
            fun x(i: Int)=(i+.5f)*step
            for(i in 0..2)drawLine(grid,Offset(0f,height*i/2),Offset(size.width,height*i/2),1f)
            if(panel==0) {
                var first=0
                while(first<bands.size) {
                    val band=bands[first];var end=first+1
                    while(end<bands.size && bands[end]==band)end++
                    if(band!=null) {
                        drawRect(bandColor,Offset(first*step,y(band.maxC)),Size((end-first)*step,y(band.minC)-y(band.maxC)))
                        listOf(band.minC,band.maxC).forEach{edge->drawLine(bandStroke,Offset(first*step,y(edge)),Offset(end*step,y(edge)),1f,pathEffect=PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(),3.dp.toPx())))}
                    }
                    first=end
                }
            }
            var firstGap=0
            while(firstGap<values.size) {
                if(!values[firstGap].gap && values[firstGap].average!=null){firstGap++;continue}
                var end=firstGap+1
                while(end<values.size && (values[end].gap || values[end].average==null))end++
                val left=firstGap*step;val right=end*step
                drawRect(grid.copy(alpha=.2f),Offset(left,0f),Size(right-left,height))
                clipRect(left,0f,right,height) {
                    var stripe=left-height
                    while(stripe<right) {
                        drawLine(hatch,Offset(stripe,height),Offset(stripe+height,0f),1f)
                        stripe+=6.dp.toPx()
                    }
                }
                firstGap=end
            }
            val line=Path();var drawing=false
            values.forEachIndexed {i,v->
                if(v.gap || v.average==null)drawing=false
                if(v.average!=null && !v.gap) {
                    if(week && v.min!=null && v.max!=null)drawLine(color.copy(alpha=.24f),Offset(x(i),y(v.min)),Offset(x(i),y(v.max)),step.coerceAtLeast(1f))
                    if(drawing)line.lineTo(x(i),y(v.average))else line.moveTo(x(i),y(v.average))
                    drawing=true
                    if(i==values.lastIndex)drawCircle(color,3.dp.toPx(),Offset(x(i),y(v.average)))
                }
            }
            drawPath(line,color,style=androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx(),pathEffect=if(panel==1)PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(),4.dp.toPx()))else null))
            if(panel==0) {
                val from=Instant.parse(series.from).toEpochMilli();val duration=(Instant.parse(series.to).toEpochMilli()-from).coerceAtLeast(1)
                commands.forEach {event->
                    val at=Instant.parse(event.data.dispatchedAt).toEpochMilli();val mx=(at-from).toFloat()/duration*size.width
                    val index=((at-from).toDouble()/duration*points.size).toInt().coerceIn(points.indices)
                    val my=values[index].average?.let{y(it)} ?: (height/2);val r=3.dp.toPx()
                    drawCircle(surface,r,Offset(mx,my));drawCircle(commandColor,r,Offset(mx,my),style=androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx()))
                }
            }
            if(selected in points.indices)drawLine(hatch,Offset(x(selected),0f),Offset(x(selected),height),1.dp.toPx())
        }
        if(mini)Column(Modifier.padding(start=4.dp).height(128.dp),verticalArrangement=Arrangement.SpaceBetween) {
            listOf(high,low).forEach{Text(stringResource(R.string.home_chart_degree,number(it)),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
        }
    }
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
        listOf(series.from,points[points.size/2].at,series.to).forEach{Text(chartTime(it,week),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
    }
    if(!mini) {
        if(week)Text(stringResource(R.string.trends_7d_summary,number(average)+unit,number(lo)+unit,number(hi)+unit,count),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        if(selected in points.indices)Text(stringResource(R.string.trend_point,localTime(points[selected].at),number(values[selected].average),number(values[selected].min),number(values[selected].max),values[selected].count),style=MaterialTheme.typography.bodyMedium)
    }
    }
}
fun chartTime(value: String,week: Boolean=false): String = java.time.format.DateTimeFormatter.ofPattern(if(week)"M/d" else "H:mm",java.util.Locale.JAPAN).withZone(java.time.ZoneId.of("Asia/Tokyo")).format(Instant.parse(value))

/** Preserve elapsed time: absent buckets are holes rather than compressed or interpolated time. */
fun plotBuckets(series: SeriesResponse): List<SeriesBucket> {
    val step=when(series.resolution){SeriesResponseResolution.`1m`->60L;SeriesResponseResolution.`15m`->900L;SeriesResponseResolution.`1h`->3600L}
    val from=Instant.parse(series.from);val to=Instant.parse(series.to)
    val count=kotlin.math.ceil((to.epochSecond-from.epochSecond).toDouble()/step).toInt().coerceIn(0,1000)
    val existing=series.points.filter{Instant.parse(it.at)>=from && Instant.parse(it.at)<to}.associateBy{((Instant.parse(it.at).epochSecond-from.epochSecond)/step).toInt()}
    return List(count){i->existing[i] ?: SeriesBucket(utc(from.plusSeconds(i*step)),
        SeriesTemperatureAggregate(null,null,null,0,true),SeriesHumidityAggregate(null,null,null,0,true),SeriesOutdoorAggregate(null,null,null,0,true))}
}
