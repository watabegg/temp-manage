package dev.roomclimate

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

class CarbonCopyTest {
    @Test fun allCarbonKeysAndFormatArgumentsArePreserved() {
        val project=File(requireNotNull(System.getProperty("contractsDir"))).parentFile
        val source=File(project,"docs/ui-carbon/states.md").readLines().mapNotNull {line->
            val cells=line.split('|').drop(1).dropLast(1).map{it.trim().trim('`')}
            if(cells.size>=2 && cells[0]!="key" && cells[0].matches(Regex("[a-z][a-z0-9_]*")))cells[0] to cells[1] else null
        }.toMap()
        assertEquals(250,source.size)
        val document=DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(project,"android/app/src/main/res/values/strings.xml"))
        val nodes=document.getElementsByTagName("string")
        val actual=(0 until nodes.length).associate {i->nodes.item(i).attributes.getNamedItem("name").nodeValue to nodes.item(i).textContent.replace("\\'","'").replace("\\\"","\"")}
        source.forEach{(key,value)->assertEquals(key,value,actual[key])}
    }
}
